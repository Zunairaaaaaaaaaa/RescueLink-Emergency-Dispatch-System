// Appendix C: unit types needed for each incident type and severity (FR-5).
const INCIDENT_TYPES = ['Fire', 'Road Accident', 'Medical'];
const UNIT_TYPES = ['Ambulance', 'Fire Truck', 'Police Vehicle'];

const RULES = {
  Fire: { low: ['Fire Truck'], 4: ['Fire Truck', 'Ambulance'], 5: ['Fire Truck', 'Ambulance'] },
  'Road Accident': {
    low: ['Ambulance', 'Police Vehicle'],
    4: ['Ambulance', 'Police Vehicle'],
    5: ['Ambulance', 'Police Vehicle', 'Fire Truck'],
  },
  Medical: { low: ['Ambulance'], 4: ['Ambulance'], 5: ['Ambulance'] },
};

function requiredUnitTypes(incidentType, severity) {
  const rule = RULES[incidentType];
  if (!rule || !Number.isInteger(severity) || severity < 1 || severity > 5) {
    throw new Error(`No unit rule for ${incidentType} severity ${severity}`);
  }
  return [...(severity <= 3 ? rule.low : rule[severity])];
}

module.exports = { requiredUnitTypes, INCIDENT_TYPES, UNIT_TYPES };
