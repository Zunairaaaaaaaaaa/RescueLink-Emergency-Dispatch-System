// Event types written to the audit log (FR-12).
const EVENT_TYPES = Object.freeze({
  INCIDENT_CREATED: 'INCIDENT_CREATED',
  STATE_CHANGED: 'STATE_CHANGED',
  UNIT_ASSIGNED: 'UNIT_ASSIGNED',
  ASSIGNMENT_STATE: 'ASSIGNMENT_STATE',
  ASSIGNMENT_CANCELLED: 'ASSIGNMENT_CANCELLED',
  NO_UNIT_AVAILABLE: 'NO_UNIT_AVAILABLE',
  OVERRIDE: 'OVERRIDE',
  ESCALATED: 'ESCALATED',
  MANUAL_ACTION_REQUIRED: 'MANUAL_ACTION_REQUIRED',
  HOSPITAL_SELECTED: 'HOSPITAL_SELECTED',
  NO_HOSPITAL_CAPACITY: 'NO_HOSPITAL_CAPACITY',
  ADMIN_CHANGE: 'ADMIN_CHANGE',
});

const SYSTEM_ACTOR = 'System';

// A readable, stable label for who did something.
function actorOf(user) {
  if (!user) return SYSTEM_ACTOR;
  return `${user.name} (${user.role} #${user.id})`;
}

module.exports = { EVENT_TYPES, SYSTEM_ACTOR, actorOf };
