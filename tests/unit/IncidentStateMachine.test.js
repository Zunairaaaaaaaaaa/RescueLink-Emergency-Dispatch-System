const { IncidentStateMachine, STATES } = require('../../src/models/IncidentStateMachine');

// NFR-15: every one of the 36 from/to pairs is checked against Appendix A.
const ALLOWED = new Set([
  'Reported>Assigned', 'Reported>Cancelled',
  'Assigned>En route', 'Assigned>Cancelled', 'Assigned>Assigned',
  'En route>On scene', 'En route>Cancelled',
  'On scene>Resolved', 'On scene>Cancelled',
]);

describe('IncidentStateMachine', () => {
  const pairs = STATES.flatMap((from) => STATES.map((to) => [from, to]));

  it.each(pairs)('%s -> %s follows Appendix A', (from, to) => {
    expect(IncidentStateMachine.canTransition(from, to)).toBe(ALLOWED.has(`${from}>${to}`));
  });

  it('rejects unknown states', () => {
    expect(IncidentStateMachine.canTransition('Lost', 'Assigned')).toBe(false);
    expect(IncidentStateMachine.allowedNext('Lost')).toEqual([]);
  });

  it('marks Resolved and Cancelled as final', () => {
    expect(STATES.filter(IncidentStateMachine.isFinal)).toEqual(['Resolved', 'Cancelled']);
  });

  it('allowedNext returns a copy', () => {
    IncidentStateMachine.allowedNext('Reported').push('Resolved');
    expect(IncidentStateMachine.allowedNext('Reported')).toEqual(['Assigned', 'Cancelled']);
  });

  describe('canCancel', () => {
    it.each([
      ['Citizen', 'Reported', true],
      ['Citizen', 'Assigned', false],
      ['Citizen', 'En route', false],
      ['Dispatcher', 'Reported', true],
      ['Dispatcher', 'Assigned', true],
      ['Dispatcher', 'En route', true],
      ['Dispatcher', 'On scene', true],
      ['Dispatcher', 'Resolved', false],
      ['Dispatcher', 'Cancelled', false],
      ['Unit Crew', 'Reported', false],
      ['Admin', 'Reported', false],
    ])('%s in %s -> %p', (role, state, expected) => {
      expect(IncidentStateMachine.canCancel(role, state)).toBe(expected);
    });
  });
});
