// UC-5: crew accepts and progresses an assignment; the incident state follows.
//
// Multi-unit rule (SDS 16 "Multiple-unit completion"):
//   - the incident goes En route when the first crew accepts,
//   - On scene when the first unit arrives,
//   - Resolved when no active assignment is left.
const AppError = require('../utils/AppError');
const { validate, parseId } = require('../utils/validate');
const { AssignmentStateMachine } = require('../models/AssignmentStateMachine');
const { EVENT_TYPES, actorOf } = require('../models/events');

const CREW_STATES = ['En route', 'On scene', 'Resolved'];
const AUTO_ACCEPT_ACTOR = 'System (demo auto-accept)';

class AssignmentService {
  constructor({
    assignments, incidents, units, nodes, events, incidentService, hospitalService, simulator, transaction,
    notify = () => {}, now = () => Date.now(),
  }) {
    this.assignments = assignments;
    this.incidents = incidents;
    this.units = units;
    this.nodes = nodes;
    this.events = events;
    this.incidentService = incidentService;
    this.hospitalService = hospitalService;
    this.simulator = simulator;
    this.transaction = transaction;
    this.notify = notify;
    this.now = now;
  }

  timestamp() {
    return new Date(this.now()).toISOString();
  }

  // The crew's current assignment with what they need to respond.
  getMine(user) {
    if (!user.unitId) throw AppError.notFound('Your account is not linked to a unit. Ask an admin.');
    const assignment = this.assignments.findActiveByUnit(user.unitId);
    const unit = this.units.findById(user.unitId);
    if (!assignment) return { unit, assignment: null };
    const incident = this.incidentService.describe(this.incidents.findById(assignment.incidentId));
    return {
      unit,
      assignment: {
        ...assignment,
        arrived: unit.currentNode === incident.node && !this.simulator.isMoving(unit.id),
      },
      incident: {
        id: incident.id, type: incident.type, severity: incident.severity, state: incident.state,
        node: incident.node, nodeName: incident.nodeName, description: incident.description,
        hospitalName: incident.hospitalName,
      },
    };
  }

  updateStatus(user, rawId, body) {
    const { state } = validate(body).oneOf('state', CREW_STATES, { label: 'State' }).result();
    const assignment = this.assignments.findById(parseId(rawId, 'assignment id'));
    if (!assignment || assignment.unitId !== user.unitId) throw AppError.notFound('Assignment not found');
    if (!AssignmentStateMachine.canTransition(assignment.state, state)) {
      throw AppError.conflict(`Cannot change assignment from "${assignment.state}" to "${state}"`);
    }

    const actor = actorOf(user);
    if (state === 'En route') this.accept(assignment, actor);
    if (state === 'On scene') this.arrive(assignment, actor);
    if (state === 'Resolved') this.complete(assignment, actor);
    return this.getMine(user);
  }

  // UC-5 steps 3-6: accept, stop the escalation timer, start moving.
  accept(assignment, actor) {
    this.transaction(() => {
      this.move(assignment, 'En route', actor);
      const incident = this.incidents.findById(assignment.incidentId);
      if (incident.state === 'Assigned') {
        this.incidentService.changeState(incident.id, 'En route', actor);
        this.incidents.setDeadline(incident.id, null);
      }
      this.transaction.afterCommit(() => this.simulator.start(assignment.id));
    });
  }

  // Demo only (config.autoAcceptSeconds): accepts jobs no crew has answered
  // within `seconds`, so one person can run a demo without a crew login per
  // vehicle. Logged under its own actor so it is never mistaken for a crew.
  autoAcceptDue(seconds) {
    const cutoff = this.now() - seconds * 1000;
    const accepted = [];
    for (const assignment of this.assignments.findByState('Assigned')) {
      if (Date.parse(assignment.assignedAt) > cutoff) continue;
      try {
        this.accept(assignment, AUTO_ACCEPT_ACTOR);
        accepted.push(assignment.id);
      } catch (err) {
        if (!(err instanceof AppError)) throw err; // changed meanwhile (cancelled, overridden)
      }
    }
    return accepted;
  }

  // UC-5 steps 7-8: arrival, then hospital selection for an ambulance.
  arrive(assignment, actor) {
    const unit = this.units.findById(assignment.unitId);
    const incident = this.incidents.findById(assignment.incidentId);
    if (unit.currentNode !== incident.node || this.simulator.isMoving(unit.id)) {
      throw AppError.conflict('The unit has not reached the incident location yet');
    }
    this.transaction(() => {
      this.move(assignment, 'On scene', actor);
      if (this.incidents.findById(incident.id).state === 'En route') {
        this.incidentService.changeState(incident.id, 'On scene', actor);
      }
      if (assignment.requiredType === 'Ambulance') {
        this.hospitalService.reserveBed(incident.id, actor);
      }
    });
  }

  // UC-5 steps 9-10: finish the job and free the unit.
  complete(assignment, actor) {
    this.transaction(() => {
      this.incidentService.endAssignment(assignment, 'Resolved', actor);
      this.resolveIncidentIfDone(assignment.incidentId, actor);
    });
  }

  resolveIncidentIfDone(incidentId, actor) {
    const incident = this.incidents.findById(incidentId);
    if (incident.state === 'On scene' && this.assignments.findActiveByIncident(incidentId).length === 0) {
      this.incidentService.changeState(incidentId, 'Resolved', actor);
      this.incidents.setDeadline(incidentId, null);
      this.hospitalService.scheduleDischarge(incidentId);
    }
  }

  // Dispatcher closes an On scene incident (SDS 8.2): units on scene are
  // resolved, any still travelling or unaccepted are cancelled.
  resolveIncident(user, rawId) {
    const incident = this.incidents.findById(parseId(rawId, 'incident id'));
    if (!incident) throw AppError.notFound('Incident not found');
    if (incident.state !== 'On scene') {
      throw AppError.conflict(`Only an incident that is On scene can be resolved (it is "${incident.state}")`);
    }
    const actor = actorOf(user);
    this.transaction(() => {
      for (const assignment of this.assignments.findActiveByIncident(incident.id)) {
        this.incidentService.endAssignment(assignment, assignment.state === 'On scene' ? 'Resolved' : 'Cancelled', actor);
      }
      this.incidentService.changeState(incident.id, 'Resolved', actor);
      this.incidents.setDeadline(incident.id, null);
      this.hospitalService.scheduleDischarge(incident.id);
    });
    return this.incidentService.describe(this.incidents.findById(incident.id));
  }

  move(assignment, to, actor) {
    const at = this.timestamp();
    if (!this.assignments.transition(assignment.id, assignment.state, to, at)) {
      throw AppError.conflict('Assignment was changed by someone else. Please refresh.');
    }
    this.events.record({
      eventType: EVENT_TYPES.ASSIGNMENT_STATE, actor, incidentId: assignment.incidentId,
      oldValue: { assignmentId: assignment.id, state: assignment.state },
      newValue: { state: to, unitId: assignment.unitId }, timestamp: at,
    });
    this.notify('assignment.changed', {
      incidentId: assignment.incidentId, assignmentId: assignment.id, unitId: assignment.unitId, state: to,
    });
  }
}

module.exports = AssignmentService;
