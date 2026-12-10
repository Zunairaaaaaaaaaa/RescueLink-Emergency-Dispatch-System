// FR-7 / Appendix A: allowed incident state transitions.
const STATES = ['Reported', 'Assigned', 'En route', 'On scene', 'Resolved', 'Cancelled'];

const TRANSITIONS = {
  Reported: ['Assigned', 'Cancelled'],
  // Assigned -> Assigned is a reassignment (override or escalation)
  Assigned: ['En route', 'Cancelled', 'Assigned'],
  'En route': ['On scene', 'Cancelled'],
  'On scene': ['Resolved', 'Cancelled'],
  Resolved: [],
  Cancelled: [],
};

const FINAL_STATES = ['Resolved', 'Cancelled'];

class IncidentStateMachine {
  static canTransition(from, to) {
    return (TRANSITIONS[from] || []).includes(to);
  }

  static allowedNext(from) {
    return [...(TRANSITIONS[from] || [])];
  }

  static isFinal(state) {
    return FINAL_STATES.includes(state);
  }

  // Citizens may cancel their own incident only while it is Reported (UC-3 A1);
  // Dispatchers may cancel any open incident (Appendix A).
  static canCancel(role, state) {
    if (!IncidentStateMachine.canTransition(state, 'Cancelled')) return false;
    if (role === 'Dispatcher') return true;
    return role === 'Citizen' && state === 'Reported';
  }
}

module.exports = { IncidentStateMachine, STATES, FINAL_STATES };
