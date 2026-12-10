// FR-4, FR-5, FR-10, FR-15 / UC-4, UC-7 / SDS Figure 7: assign the nearest
// free unit of each required type, reserving it atomically; reassign on
// escalation; dispatcher override.
const Dijkstra = require('./Dijkstra');
const AppError = require('../utils/AppError');
const { validate, parseId } = require('../utils/validate');
const { IncidentStateMachine } = require('../models/IncidentStateMachine');
const { UNIT_TYPES } = require('../models/unitRequirements');
const { deadlineFrom, MAX_ESCALATIONS } = require('../models/escalationPolicy');
const { EVENT_TYPES, SYSTEM_ACTOR } = require('../models/events');

const OVERRIDABLE_INCIDENT_STATES = ['Reported', 'Assigned', 'En route']; // UC-7 precondition
const REPLACEABLE_ASSIGNMENT_STATES = ['Assigned', 'En route'];

class DispatchService {
  constructor({
    incidents, units, roads, assignments, events, incidentService, queue, transaction, config,
    notify = () => {}, now = () => Date.now(),
  }) {
    this.incidents = incidents;
    this.units = units;
    this.roads = roads;
    this.assignments = assignments;
    this.events = events;
    this.incidentService = incidentService;
    this.queue = queue;
    this.transaction = transaction;
    this.config = config;
    this.notify = notify;
    this.now = now;
  }

  timestamp() {
    return new Date(this.now()).toISOString();
  }

  graph() {
    return new Dijkstra(this.roads.findEnabled());
  }

  // Free units of a type that can reach the node, nearest first (ties: lower id).
  findCandidates(type, node, { excludeUnitIds = [], graph = this.graph() } = {}) {
    return this.units.findAvailable(type)
      .filter((unit) => !excludeUnitIds.includes(unit.id))
      .map((unit) => ({ unit, route: graph.shortestPath(unit.currentNode, node) }))
      .filter((candidate) => candidate.route !== null)
      .sort((a, b) => a.route.seconds - b.route.seconds || a.unit.id - b.unit.id);
  }

  findNearestUnit(type, node, options) {
    return this.findCandidates(type, node, options)[0] || null;
  }

  // UC-4 for one incident: tries every pending requirement. Returns what was
  // assigned and which types are still waiting for a unit.
  dispatchIncident(incidentId, actor = SYSTEM_ACTOR) {
    const incident = this.incidents.findById(incidentId);
    if (!incident) throw AppError.notFound('Incident not found');
    if (IncidentStateMachine.isFinal(incident.state)) {
      throw AppError.conflict('Incident is already resolved or cancelled');
    }

    const graph = this.graph();
    const assigned = [];
    const unavailable = [];

    for (const requirement of this.incidents.findPendingRequirements(incidentId)) {
      const candidates = this.findCandidates(requirement.requiredType, incident.node, { graph });
      const assignment = this.reserveFirst(incidentId, requirement.requiredType, candidates, actor);
      if (assignment) {
        assigned.push(assignment);
      } else {
        unavailable.push(requirement.requiredType);
        this.reportUnavailable(incidentId, requirement, candidates.length === 0, actor);
      }
    }

    return { incidentId, assigned, unavailable };
  }

  // SDS 7.3: re-check and reserve inside one transaction, falling back to the
  // next nearest candidate when a unit was taken meanwhile (Figure 7).
  reserveFirst(incidentId, requiredType, candidates, actor) {
    return this.transaction(() => {
      const incident = this.incidents.findById(incidentId);
      if (!incident || IncidentStateMachine.isFinal(incident.state)) return null;
      const stillPending = this.incidents.findPendingRequirements(incidentId)
        .some((r) => r.requiredType === requiredType);
      if (!stillPending) return null;

      for (const { unit, route } of candidates) {
        if (!this.units.reserve(unit.id)) continue;
        return this.assignUnit(incident, requiredType, unit, route, actor);
      }
      return null;
    });
  }

  // Creates the assignment for an already reserved unit, logs it, moves a
  // Reported incident to Assigned and starts its escalation timer (UC-4 steps 6-9).
  // Must run inside a transaction.
  assignUnit(incident, requiredType, unit, route, actor, extraLog = {}) {
    const at = this.timestamp();
    const assignmentId = this.assignments.create({
      incidentId: incident.id, unitId: unit.id, requiredType, route: route.nodes, etaSeconds: route.seconds, assignedAt: at,
    });
    this.incidents.setRequirementAlerted(incident.id, requiredType, false);
    this.events.record({
      eventType: EVENT_TYPES.UNIT_ASSIGNED, actor, incidentId: incident.id,
      newValue: {
        assignmentId, unitId: unit.id, unitName: unit.name, requiredType, etaSeconds: route.seconds, route: route.nodes, ...extraLog,
      },
      timestamp: at,
    });

    const current = this.incidents.findById(incident.id);
    if (current.state === 'Reported') this.incidentService.changeState(incident.id, 'Assigned', actor);
    // UC-8 A1: once manual action is required the timer stays stopped, or every
    // reassignment would start it again and escalate the incident forever.
    if (['Reported', 'Assigned'].includes(current.state) && current.escalationCount < MAX_ESCALATIONS) {
      this.incidents.setDeadline(incident.id, deadlineFrom(this.now(), current.severity, this.config.escalationTimeFactor));
    }
    this.notify('assignment.created', { incidentId: incident.id, assignmentId, unitId: unit.id });

    return {
      assignmentId, incidentId: incident.id, unitId: unit.id, unitName: unit.name, unitType: unit.type,
      requiredType, route: route.nodes, etaSeconds: route.seconds, state: 'Assigned',
    };
  }

  // UC-4 A1/A2: the requirement stays pending. Log it once, not on every retry.
  reportUnavailable(incidentId, requirement, noRoute, actor) {
    if (requirement.alerted) return;
    const reason = noRoute ? 'No free unit of this type can reach the incident' : 'All candidate units were taken';
    this.transaction(() => {
      this.incidents.setRequirementAlerted(incidentId, requirement.requiredType, true);
      this.events.record({
        eventType: EVENT_TYPES.NO_UNIT_AVAILABLE, actor, incidentId,
        newValue: { requiredType: requirement.requiredType, reason },
        timestamp: this.timestamp(),
      });
      this.notify('dispatcher.alert', {
        incidentId, level: 'warning', message: `Incident #${incidentId}: no ${requirement.requiredType} available. ${reason}.`,
      });
    });
  }

  // UC-4 A3: incidents are served in priority order, so when several compete
  // for one unit the most urgent gets it.
  dispatchCycle() {
    const results = [];
    for (const incident of this.queue.ordered()) {
      if (this.incidents.findPendingRequirements(incident.id).length === 0) continue;
      results.push(this.dispatchIncident(incident.id));
    }
    return results;
  }

  // Dispatcher "retry dispatch" button (SDS Figure 5).
  retry(rawId, actor) {
    return this.dispatchIncident(parseId(rawId, 'incident id'), actor);
  }

  // UC-8 step 4: swap each unaccepted assignment for another free unit of the
  // same type. If none is free the current unit keeps the job. Returns the
  // assignments that were replaced.
  reassignUnaccepted(incidentId, actor = SYSTEM_ACTOR) {
    const replaced = [];
    const incident = this.incidents.findById(incidentId);
    for (const old of this.assignments.findActiveByIncident(incidentId).filter((a) => a.state === 'Assigned')) {
      const [candidate] = this.findCandidates(old.requiredType, incident.node, { excludeUnitIds: [old.unitId] });
      if (!candidate) continue;
      const result = this.transaction(() => {
        if (!this.units.reserve(candidate.unit.id)) return null;
        this.incidentService.endAssignment(old, 'Cancelled', actor);
        const created = this.assignUnit(incident, old.requiredType, candidate.unit, candidate.route, actor,
          { replacesUnitId: old.unitId, reason: 'Not accepted in time' });
        if (this.incidents.findById(incidentId).state === 'Assigned') {
          this.incidentService.changeState(incidentId, 'Assigned', actor, { reassignment: true });
        }
        return { from: old.unitId, to: created };
      });
      if (result) replaced.push(result);
    }
    return replaced;
  }

  // Free units of the type, ranked by ETA, for the override panel (UC-7 step 3).
  candidatesFor(rawId, query = {}) {
    const incident = this.incidents.findById(parseId(rawId, 'incident id'));
    if (!incident) throw AppError.notFound('Incident not found');
    const { type } = validate(query).oneOf('type', UNIT_TYPES, { label: 'Unit type' }).result();
    return this.findCandidates(type, incident.node).map(({ unit, route }) => ({
      unitId: unit.id, name: unit.name, type: unit.type, currentNode: unit.currentNode,
      etaSeconds: route.seconds, route: route.nodes,
    }));
  }

  // UC-7 / FR-10: dispatcher replaces a unit, or fills a pending type by hand.
  // Every rule is re-checked inside one transaction before anything changes.
  override(rawId, body, actor) {
    const incidentId = parseId(rawId, 'incident id');
    const { unitId, assignmentId, reason } = validate(body)
      .integer('unitId', { min: 1, label: 'Unit' })
      .integer('assignmentId', { min: 1, optional: true, label: 'Assignment' })
      .string('reason', { min: 5, max: 300, label: 'Override reason' })
      .result();

    return this.transaction(() => {
      const incident = this.incidents.findById(incidentId);
      if (!incident) throw AppError.notFound('Incident not found');
      if (!OVERRIDABLE_INCIDENT_STATES.includes(incident.state)) {
        throw AppError.conflict(`Assignments cannot be changed while the incident is "${incident.state}"`);
      }

      const unit = this.units.findById(unitId);
      if (!unit || !unit.enabled) throw AppError.badRequest('That unit does not exist or is disabled');
      if (unit.status !== 'Available') throw AppError.conflict(`${unit.name} is busy with another incident`);

      let old = null;
      let requiredType;
      if (assignmentId) {
        old = this.assignments.findById(assignmentId);
        if (!old || old.incidentId !== incidentId) throw AppError.notFound('Assignment not found for this incident');
        if (!REPLACEABLE_ASSIGNMENT_STATES.includes(old.state)) {
          throw AppError.conflict(`A unit that is "${old.state}" cannot be replaced`);
        }
        requiredType = old.requiredType;
      } else {
        requiredType = unit.type;
        const pending = this.incidents.findPendingRequirements(incidentId).some((r) => r.requiredType === unit.type);
        if (!pending) throw AppError.conflict(`This incident has no unassigned ${unit.type} requirement`);
      }
      if (unit.type !== requiredType) {
        throw AppError.badRequest(`A ${requiredType} is needed, but ${unit.name} is a ${unit.type}`);
      }

      const route = this.graph().shortestPath(unit.currentNode, incident.node);
      if (!route) throw AppError.conflict(`${unit.name} has no route to the incident`);
      if (!this.units.reserve(unit.id)) throw AppError.conflict(`${unit.name} was just taken by another incident`);

      if (old) this.incidentService.endAssignment(old, 'Cancelled', actor);
      const created = this.assignUnit(incident, requiredType, unit, route, actor, { override: true });
      if (old && this.incidents.findById(incidentId).state === 'Assigned') {
        this.incidentService.changeState(incidentId, 'Assigned', actor, { reassignment: true });
      }
      this.events.record({
        eventType: EVENT_TYPES.OVERRIDE, actor, incidentId,
        oldValue: old ? { assignmentId: old.id, unitId: old.unitId, state: old.state } : null,
        newValue: { assignmentId: created.assignmentId, unitId: unit.id, unitName: unit.name, reason },
        timestamp: this.timestamp(),
      });
      return created;
    });
  }
}

module.exports = { DispatchService };
