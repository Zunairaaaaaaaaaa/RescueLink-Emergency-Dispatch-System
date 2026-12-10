// Assignment progress for one unit (UC-5). "En route" is the crew accepting.
const TRANSITIONS = {
  Assigned: ['En route', 'Cancelled'],
  'En route': ['On scene', 'Cancelled'],
  'On scene': ['Resolved', 'Cancelled'],
  Resolved: [],
  Cancelled: [],
};

const ACTIVE_STATES = ['Assigned', 'En route', 'On scene'];

class AssignmentStateMachine {
  static canTransition(from, to) {
    return (TRANSITIONS[from] || []).includes(to);
  }

  static isActive(state) {
    return ACTIVE_STATES.includes(state);
  }
}

module.exports = { AssignmentStateMachine, ACTIVE_STATES, ASSIGNMENT_STATES: Object.keys(TRANSITIONS) };
