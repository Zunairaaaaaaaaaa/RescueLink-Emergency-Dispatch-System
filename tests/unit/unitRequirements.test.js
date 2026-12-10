const { requiredUnitTypes } = require('../../src/models/unitRequirements');

describe('requiredUnitTypes (Appendix C)', () => {
  it.each([
    ['Fire', 1, ['Fire Truck']],
    ['Fire', 3, ['Fire Truck']],
    ['Fire', 4, ['Fire Truck', 'Ambulance']],
    ['Fire', 5, ['Fire Truck', 'Ambulance']],
    ['Road Accident', 2, ['Ambulance', 'Police Vehicle']],
    ['Road Accident', 4, ['Ambulance', 'Police Vehicle']],
    ['Road Accident', 5, ['Ambulance', 'Police Vehicle', 'Fire Truck']],
    ['Medical', 1, ['Ambulance']],
    ['Medical', 5, ['Ambulance']],
  ])('%s severity %i needs %p', (type, severity, expected) => {
    expect(requiredUnitTypes(type, severity)).toEqual(expected);
  });

  it('returns a fresh array each time', () => {
    requiredUnitTypes('Fire', 1).push('Police Vehicle');
    expect(requiredUnitTypes('Fire', 1)).toEqual(['Fire Truck']);
  });

  it.each([['Flood', 3], ['Fire', 0], ['Fire', 6], ['Fire', 2.5]])('rejects %s / %p', (type, severity) => {
    expect(() => requiredUnitTypes(type, severity)).toThrow('No unit rule');
  });
});
