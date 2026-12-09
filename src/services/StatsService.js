// Analytics for dispatchers and admins: response times, workload and capacity.
const { STATES } = require('../models/IncidentStateMachine');
const { INCIDENT_TYPES } = require('../models/unitRequirements');

const summarise = (values) => {
  if (values.length === 0) return { count: 0, average: null, p90: null };
  const sorted = [...values].sort((a, b) => a - b);
  const p90 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)];
  const average = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
  return { count: sorted.length, average: Math.round(average), p90: Math.round(p90) };
};

// Fills missing keys with zero so charts always show every category.
const complete = (rows, keys) => {
  const counts = Object.fromEntries(rows.map((r) => [r.key, r.count]));
  return keys.map((key) => ({ key, count: counts[key] || 0 }));
};

class StatsService {
  constructor({ stats, now = () => Date.now() }) {
    this.stats = stats;
    this.now = now;
  }

  // `days` limits the response-time window (default 7).
  overview({ days = 7 } = {}) {
    const window = Math.min(Math.max(Number(days) || 7, 1), 365);
    const since = new Date(this.now() - window * 86_400_000).toISOString();
    const dayAgo = new Date(this.now() - 86_400_000).toISOString();
    const byState = complete(this.stats.countsBy('state'), STATES);
    const times = this.stats.responseTimes(since);

    return {
      generatedAt: new Date(this.now()).toISOString(),
      windowDays: window,
      totals: {
        incidents: byState.reduce((sum, s) => sum + s.count, 0),
        open: byState.filter((s) => !['Resolved', 'Cancelled'].includes(s.key)).reduce((sum, s) => sum + s.count, 0),
        resolved: byState.find((s) => s.key === 'Resolved').count,
        cancelled: byState.find((s) => s.key === 'Cancelled').count,
      },
      byState,
      byType: complete(this.stats.countsBy('type'), INCIDENT_TYPES),
      bySeverity: complete(this.stats.countsBy('initialSeverity'), [1, 2, 3, 4, 5]),
      responseTimes: {
        toAssignment: summarise(times.toAssignment),
        toAcceptance: summarise(times.toAcceptance),
        toOnScene: summarise(times.toOnScene),
        toResolution: summarise(times.toResolution),
      },
      perHour: this.stats.perHour(dayAgo),
      topLocations: this.stats.topLocations(),
      escalations: this.stats.escalations(),
      units: this.stats.unitUtilisation(),
      unitWorkload: this.stats.unitWorkload(),
      hospitals: this.stats.hospitalOccupancy(),
    };
  }
}

module.exports = { StatsService, summarise };
