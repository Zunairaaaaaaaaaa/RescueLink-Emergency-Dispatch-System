// FR-2, FR-7, FR-12 / UC-2, UC-3: reporting, tracking, cancelling and
// validated state changes, each recorded in the audit log.
const AppError = require('../utils/AppError');
const { validate, parseId } = require('../utils/validate');
const { IncidentStateMachine, STATES } = require('../models/IncidentStateMachine');
const { requiredUnitTypes, INCIDENT_TYPES } = require('../models/unitRequirements');
const { EVENT_TYPES, actorOf } = require('../models/events');

const STAFF_ROLES = ['Dispatcher', 'Admin'];

class IncidentService {
  constructor({ incidents, events, nodes, assignments, units, transaction, config, now = () => Date.now() }) {
    this.incidents = incidents;
    this.events = events;
    this.nodes = nodes;
    this.assignments = assignments;
    this.units = units;
    this.transaction = transaction;
    this.config = config;
    this.now = now;
  }

  timestamp() {
    return new Date(this.now()).toISOString();
  }

  async createIncident(user, body) {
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
    const fields = v.result();

    // UC-2 A2: limit how many reports one citizen can submit in a window.
    const { max, windowMinutes } = this.config.reportRateLimit;
    const since = new Date(this.now() - windowMinutes * 60_000).toISOString();
    if (this.incidents.countByReporterSince(user.id, since) >= max) {
      throw new AppError(429, `You can submit at most ${max} reports every ${windowMinutes} minutes. Please wait and try again.`);
    }

    const createdAt = this.timestamp();
    const id = this.transaction(() => {
      const incidentId = this.incidents.create({ ...fields, reporterId: user.id, createdAt });
      for (const type of requiredUnitTypes(fields.type, fields.severity)) {
        this.incidents.addRequirement(incidentId, type);
      }
      this.events.record({
        eventType: EVENT_TYPES.INCIDENT_CREATED,
        actor: actorOf(user),
        incidentId,
        newValue: { state: 'Reported', type: fields.type, severity: fields.severity, node: fields.node },
        timestamp: createdAt,
      });
      return incidentId;
    });

    return this.describe(this.incidents.findById(id));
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
      const at = this.timestamp();
      for (const assignment of this.assignments.findActiveByIncident(incident.id)) {
        this.assignments.setState(assignment.id, 'Cancelled', at);
        this.units.release(assignment.unitId);
        this.events.record({
          eventType: EVENT_TYPES.ASSIGNMENT_CANCELLED, actor: actorOf(user), incidentId: incident.id,
          oldValue: { assignmentId: assignment.id, state: assignment.state },
          newValue: { state: 'Cancelled', unitId: assignment.unitId }, timestamp: at,
        });
      }
      this.changeState(incident.id, 'Cancelled', actorOf(user), { reason });
      this.incidents.setDeadline(incident.id, null);
    });

    return this.describe(this.incidents.findById(incident.id));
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
      return { from, to };
    });
  }

  describe(incident) {
    const node = this.nodes.findById(incident.node);
    const pending = new Set(this.incidents.findPendingRequirements(incident.id).map((r) => r.requiredType));
    return {
      ...incident,
      nodeName: node ? node.name : null,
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

module.exports = { IncidentService, STAFF_ROLES };
