// FR-9 / UC-8 / SDS 7.5 / Appendix B: escalate incidents not accepted in time.
//
// The deadline lives in incidents.deadlineAt, so timers survive a restart
// (NFR-5): checkDeadlines() simply looks for overdue rows.
const { EVENT_TYPES, SYSTEM_ACTOR } = require('../models/events');
const { MAX_ESCALATIONS, deadlineFrom, escalatedSeverity } = require('../models/escalationPolicy');

class EscalationService {
  constructor({ incidents, events, dispatchService, transaction, config, notify = () => {}, now = () => Date.now() }) {
    this.incidents = incidents;
    this.events = events;
    this.dispatch = dispatchService;
    this.transaction = transaction;
    this.timeFactor = config.escalationTimeFactor;
    this.notify = notify;
    this.now = now;
  }

  // Run every second by the scheduler.
  checkDeadlines() {
    const nowIso = new Date(this.now()).toISOString();
    return this.incidents.findOverdue(nowIso).map((incident) => this.escalate(incident.id));
  }

  escalate(incidentId) {
    // SDS 7.5: verify the incident is still waiting before escalating
    const incident = this.incidents.findById(incidentId);
    const nowMs = this.now();
    if (!incident || !['Reported', 'Assigned'].includes(incident.state)
      || !incident.deadlineAt || Date.parse(incident.deadlineAt) > nowMs) {
      return null;
    }

    const severity = escalatedSeverity(incident.severity);
    const escalationCount = incident.escalationCount + 1;
    const manualActionRequired = escalationCount >= MAX_ESCALATIONS;
    const at = new Date(nowMs).toISOString();

    this.transaction(() => {
      // UC-8 A1: after the third escalation the timer stops and a person must act
      const deadlineAt = manualActionRequired ? null : deadlineFrom(nowMs, severity, this.timeFactor);
      this.incidents.escalate(incidentId, severity, escalationCount, deadlineAt, at);
      this.events.record({
        eventType: EVENT_TYPES.ESCALATED, actor: SYSTEM_ACTOR, incidentId,
        oldValue: { severity: incident.severity, escalationCount: incident.escalationCount },
        newValue: { severity, escalationCount, nextDeadline: deadlineAt },
        timestamp: at,
      });
      if (manualActionRequired) {
        this.events.record({
          eventType: EVENT_TYPES.MANUAL_ACTION_REQUIRED, actor: SYSTEM_ACTOR, incidentId,
          newValue: { escalationCount }, timestamp: at,
        });
      }
      this.notify('incident.escalated', { incidentId, severity, escalationCount, manualActionRequired });
      this.notify('dispatcher.alert', {
        incidentId,
        level: manualActionRequired ? 'critical' : 'warning',
        message: manualActionRequired
          ? `Incident #${incidentId}: manual action required after ${escalationCount} escalations.`
          : `Incident #${incidentId} escalated to severity ${severity} (not accepted in time).`,
      });
    });

    // UC-8 step 4: try other units if the crew has not accepted; retry if unassigned
    const reassigned = incident.state === 'Assigned' ? this.dispatch.reassignUnaccepted(incidentId) : [];
    if (this.incidents.findPendingRequirements(incidentId).length > 0) this.dispatch.dispatchIncident(incidentId);

    return { incidentId, severity, escalationCount, manualActionRequired, reassigned };
  }
}

module.exports = EscalationService;
