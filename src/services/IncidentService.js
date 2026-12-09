// FR-2, FR-7, FR-12 / UC-2, UC-3: reporting, tracking, cancelling and
// validated state changes, each recorded in the audit log.
const crypto = require('crypto');
const AppError = require('../utils/AppError');
const { validate, parseId } = require('../utils/validate');
const { IncidentStateMachine, STATES } = require('../models/IncidentStateMachine');
const { requiredUnitTypes, INCIDENT_TYPES } = require('../models/unitRequirements');
const { EVENT_TYPES, actorOf } = require('../models/events');
const { deadlineFrom } = require('../models/escalationPolicy');

const STAFF_ROLES = ['Dispatcher', 'Admin'];

const hashCode = (code) => crypto.createHash('sha256').update(code).digest('hex');

// Keeps a leading + and digits; 7-15 digits is the international range.
function normalisePhone(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[\s\-().]/g, '');
  return /^\+?\d{7,15}$/.test(digits) ? digits : null;
}

const guestActor = (name, phone) => `Guest ${name} (${phone})`;

// Publishes (after commit, via notify):
//   incident.created { incidentId }, incident.changed { incidentId, from, to },
//   assignment.changed { incidentId, assignmentId, unitId, state },
//   unit.released { unitId }, hospital.beds { hospitalId }
class IncidentService {
  constructor({
    incidents, events, nodes, assignments, units, hospitals, transaction, config,
    notify = () => {}, now = () => Date.now(),
  }) {
    this.incidents = incidents;
    this.events = events;
    this.nodes = nodes;
    this.assignments = assignments;
    this.units = units;
    this.hospitals = hospitals;
    this.transaction = transaction;
    this.config = config;
    this.notify = notify;
    this.now = now;
  }

  timestamp() {
    return new Date(this.now()).toISOString();
  }

  // Field checks shared by signed-in and guest reports (UC-2 A1).
  reportValidator(body) {
    const v = validate(body)
      .oneOf('type', INCIDENT_TYPES, { label: 'Incident type' })
      .integer('severity', { min: 1, max: 5, label: 'Severity' })
      .integer('node', { min: 1, label: 'Location' })
      .string('description', { min: 5, max: 1000, label: 'Description' });
    const { node } = v.values;
    if (node !== undefined) {
      const found = this.nodes.findById(node);
      v.check('node', found && found.enabled, 'Location does not exist on the city map');
    }
    return v;
  }

  limitReached(count, { max, windowMinutes }) {
    if (count >= max) {
      throw new AppError(429, `Too many reports: at most ${max} every ${windowMinutes} minutes. If lives are at risk, call 1122 now.`);
    }
  }

  since(windowMinutes) {
    return new Date(this.now() - windowMinutes * 60_000).toISOString();
  }

  // Stores the report with its unit requirements, starts the escalation timer
  // and logs it, all in one transaction.
  store(fields, extra, actor) {
    const createdAt = this.timestamp();
    return this.transaction(() => {
      // FR-9: the escalation timer runs from the moment of reporting
      const deadlineAt = deadlineFrom(this.now(), fields.severity, this.config.escalationTimeFactor);
      const incidentId = this.incidents.create({ ...fields, ...extra, createdAt, deadlineAt });
      for (const type of requiredUnitTypes(fields.type, fields.severity)) {
        this.incidents.addRequirement(incidentId, type);
      }
      this.events.record({
        eventType: EVENT_TYPES.INCIDENT_CREATED,
        actor,
        incidentId,
        newValue: {
          state: 'Reported', type: fields.type, severity: fields.severity, node: fields.node,
          ...(extra.reporterId ? {} : { guest: true }),
        },
        timestamp: createdAt,
      });
      // Listeners (automatic dispatch, live updates) run after the commit, so
      // a listener failure can never undo the stored report (FR-14).
      this.notify('incident.created', { incidentId });
      return incidentId;
    });
  }

  async createIncident(user, body) {
    const fields = this.reportValidator(body).result();
    // UC-2 A2: limit how many reports one citizen can submit in a window.
    const limit = this.config.reportRateLimit;
    this.limitReached(this.incidents.countByReporterSince(user.id, this.since(limit.windowMinutes)), limit);
    const id = this.store(fields, { reporterId: user.id }, actorOf(user));
    return this.describe(this.incidents.findById(id));
  }

  // Emergency report without an account. A callback number is required, abuse
  // is limited per network address and per phone, and the reporter gets a
  // private tracking code (returned once; only its hash is stored).
  async createGuestIncident(body, ip) {
    const v = this.reportValidator(body)
      .string('name', { min: 2, max: 100, label: 'Your name' })
      .string('phone', { min: 1, max: 25, label: 'Phone number' });
    const phone = normalisePhone(v.values.phone);
    if (v.values.phone !== undefined && !phone) v.fail('phone', 'Enter a valid phone number, e.g. 0300 1234567');
    const { name, ...fields } = v.result();
    delete fields.phone;

    const limit = this.config.guestReportLimit;
    const since = this.since(limit.windowMinutes);
    this.limitReached(this.incidents.countByIpSince(ip || 'unknown', since), limit);
    this.limitReached(this.incidents.countByPhoneSince(phone, since), limit);

    const trackingCode = crypto.randomBytes(18).toString('base64url');
    const id = this.store(fields, {
      guestName: name, guestPhone: phone, trackingCodeHash: hashCode(trackingCode), reporterIp: ip || 'unknown',
    }, guestActor(name, phone));
    return { trackingCode, incident: this.publicView(this.incidents.findById(id)) };
  }

  // Finds a guest report by its private code; unknown codes get a 404.
  findByCode(code) {
    const incident = typeof code === 'string' && code.length >= 16 && code.length <= 64
      ? this.incidents.findByTrackingHash(hashCode(code)) : null;
    if (!incident) throw AppError.notFound('No report matches this tracking link');
    return incident;
  }

  trackByCode(code) {
    return this.publicView(this.findByCode(code));
  }

  // A guest may cancel only while no unit has been assigned (as UC-3 A1).
  cancelByCode(code) {
    const incident = this.findByCode(code);
    if (incident.state !== 'Reported') {
      throw AppError.conflict('Help is already on the way, so this report can no longer be cancelled here. Please call 1122.');
    }
    this.transaction(() => {
      this.changeState(incident.id, 'Cancelled', guestActor(incident.guestName, incident.guestPhone), { reason: 'Cancelled by reporter' });
      this.incidents.setDeadline(incident.id, null);
    });
    return this.publicView(this.incidents.findById(incident.id));
  }

  // What a guest may see through the tracking link: no audit log, no other
  // people's details, no internal fields.
  publicView(incident) {
    const full = this.describe(incident);
    return {
      id: full.id, type: full.type, severity: full.severity, state: full.state,
      node: full.node, nodeName: full.nodeName, description: full.description,
      createdAt: full.createdAt, updatedAt: full.updatedAt, guestName: full.guestName,
      hospitalName: full.hospitalName, requirements: full.requirements,
      assignments: full.assignments.map(({ unitId, unitName, unitType, state, etaSeconds, route }) =>
        ({ unitId, unitName, unitType, state, etaSeconds, route })),
      canCancel: full.state === 'Reported',
    };
  }

  listMine(user) {
    return this.incidents.findByReporter(user.id).map((incident) => this.describe(incident));
  }

  listAll(query = {}) {
    const { state } = validate(query).oneOf('state', STATES, { optional: true }).result();
    return this.incidents.findAll({ state }).map((incident) => this.describe(incident));
  }

  getIncident(user, rawId) {
    const incident = this.findVisible(user, rawId);
    return this.describe(incident);
  }

  getEvents(user, rawId) {
    const incident = this.findVisible(user, rawId);
    if (!STAFF_ROLES.includes(user.role)) throw AppError.forbidden();
    return this.events.findByIncident(incident.id);
  }

  // Citizens see their own incidents; crews see incidents their unit worked on;
  // Dispatchers and Admins see everything. Others get 404 so ids are not leaked.
  findVisible(user, rawId) {
    const incident = this.incidents.findById(parseId(rawId, 'incident id'));
    if (!incident || !this.canView(user, incident)) throw AppError.notFound('Incident not found');
    return incident;
  }

  canView(user, incident) {
    if (STAFF_ROLES.includes(user.role)) return true;
    if (user.role === 'Citizen') return incident.reporterId === user.id;
    if (user.role === 'Unit Crew' && user.unitId) {
      return this.assignments.findByIncident(incident.id).some((a) => a.unitId === user.unitId);
    }
    return false;
  }

  // Who besides staff may receive live updates about an incident (SDS 10.2).
  audienceOf(incidentId) {
    const incident = this.incidents.findById(incidentId);
    if (!incident) return { reporterId: null, unitIds: [] };
    const unitIds = [...new Set(this.assignments.findByIncident(incidentId).map((a) => a.unitId))];
    return { reporterId: incident.reporterId, unitIds };
  }

  async cancel(user, rawId, body = {}) {
    const incident = this.findVisible(user, rawId);
    const { reason } = validate(body).string('reason', { optional: true, max: 300, label: 'Reason' }).result();

    if (!IncidentStateMachine.canCancel(user.role, incident.state)) {
      if (user.role === 'Citizen' && !IncidentStateMachine.isFinal(incident.state)) {
        throw AppError.conflict('A unit is already on the way, so this incident can no longer be cancelled here. Please contact the dispatcher.');
      }
      throw AppError.conflict(`An incident in state "${incident.state}" cannot be cancelled`);
    }

    this.transaction(() => {
      const actor = actorOf(user);
      for (const assignment of this.assignments.findActiveByIncident(incident.id)) {
        this.endAssignment(assignment, 'Cancelled', actor);
      }
      // A bed reserved for this incident is no longer needed
      if (incident.hospitalId && this.hospitals.releaseBed(incident.hospitalId)) {
        this.notify('hospital.beds', { hospitalId: incident.hospitalId });
      }
      this.changeState(incident.id, 'Cancelled', actor, { reason });
      this.incidents.setDeadline(incident.id, null);
    });

    return this.describe(this.incidents.findById(incident.id));
  }

  // Finishes an active assignment as Resolved or Cancelled and frees the unit.
  // Must be called inside a transaction.
  endAssignment(assignment, state, actor) {
    const at = this.timestamp();
    this.assignments.setState(assignment.id, state, at);
    this.units.release(assignment.unitId);
    this.events.record({
      eventType: state === 'Cancelled' ? EVENT_TYPES.ASSIGNMENT_CANCELLED : EVENT_TYPES.ASSIGNMENT_STATE,
      actor, incidentId: assignment.incidentId,
      oldValue: { assignmentId: assignment.id, state: assignment.state },
      newValue: { state, unitId: assignment.unitId }, timestamp: at,
    });
    this.notify('assignment.changed', {
      incidentId: assignment.incidentId, assignmentId: assignment.id, unitId: assignment.unitId, state,
    });
    this.notify('unit.released', { unitId: assignment.unitId });
  }

  // The single place incident state changes happen (FR-7). Rejects illegal
  // jumps, keeps the current state on failure, and logs the change (FR-12).
  // Safe to call inside an outer transaction.
  changeState(incidentId, to, actor, details = {}) {
    return this.transaction(() => {
      const incident = this.incidents.findById(incidentId);
      if (!incident) throw AppError.notFound('Incident not found');
      const from = incident.state;
      if (!IncidentStateMachine.canTransition(from, to)) {
        throw AppError.conflict(`Cannot change incident from "${from}" to "${to}"`);
      }
      const at = this.timestamp();
      if (!this.incidents.updateState(incidentId, from, to, at)) {
        throw AppError.conflict('Incident was changed by someone else. Please refresh and try again.');
      }
      this.events.record({
        eventType: EVENT_TYPES.STATE_CHANGED, actor, incidentId,
        oldValue: { state: from }, newValue: { state: to, ...details }, timestamp: at,
      });
      this.notify('incident.changed', { incidentId, from, to });
      return { from, to };
    });
  }

  describe(incident) {
    const node = this.nodes.findById(incident.node);
    const hospital = incident.hospitalId ? this.hospitals.findById(incident.hospitalId) : null;
    const pending = new Set(this.incidents.findPendingRequirements(incident.id).map((r) => r.requiredType));
    // Never sent to any client
    const { trackingCodeHash, reporterIp, ...safe } = incident;
    return {
      ...safe,
      isGuest: incident.reporterId === null,
      nodeName: node ? node.name : null,
      hospitalName: hospital ? hospital.name : null,
      requirements: this.incidents.findRequirements(incident.id).map((r) => ({
        requiredType: r.requiredType,
        pending: pending.has(r.requiredType),
      })),
      assignments: this.assignments.findByIncident(incident.id).map((a) => ({
        id: a.id, unitId: a.unitId, unitName: a.unitName, unitType: a.unitType, requiredType: a.requiredType,
        state: a.state, etaSeconds: a.etaSeconds, route: a.route, assignedAt: a.assignedAt, acceptedAt: a.acceptedAt,
      })),
    };
  }
}

module.exports = { IncidentService, STAFF_ROLES, normalisePhone, hashCode };
