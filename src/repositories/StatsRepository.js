// Aggregate queries for the analytics dashboard. Durations are in seconds,
// measured from when the incident was reported.
const SECONDS = (later, earlier) => `(julianday(${later}) - julianday(${earlier})) * 86400`;

class StatsRepository {
  constructor(db) { this.db = db; }

  countsBy(column) {
    return this.db.prepare(`SELECT ${column} AS key, COUNT(*) AS count FROM incidents GROUP BY ${column} ORDER BY count DESC`).all();
  }

  // Average and 90th-percentile response times over incidents created since `sinceIso`.
  responseTimes(sinceIso) {
    const firstAssigned = this.db.prepare(`
      SELECT ${SECONDS('MIN(a.assignedAt)', 'i.createdAt')} AS s
      FROM incidents i JOIN assignments a ON a.incidentId = i.id
      WHERE i.createdAt >= ? GROUP BY i.id
    `).all(sinceIso).map((r) => r.s);

    const accepted = this.db.prepare(`
      SELECT ${SECONDS('a.acceptedAt', 'a.assignedAt')} AS s
      FROM assignments a JOIN incidents i ON i.id = a.incidentId
      WHERE a.acceptedAt IS NOT NULL AND i.createdAt >= ?
    `).all(sinceIso).map((r) => r.s);

    const stateReached = (state) => this.db.prepare(`
      SELECT ${SECONDS('MIN(e.timestamp)', 'i.createdAt')} AS s
      FROM incidents i JOIN event_log e ON e.incidentId = i.id
      WHERE e.eventType = 'STATE_CHANGED' AND json_extract(e.newValue, '$.state') = ? AND i.createdAt >= ?
      GROUP BY i.id
    `).all(state, sinceIso).map((r) => r.s);

    return {
      toAssignment: firstAssigned,
      toAcceptance: accepted,
      toOnScene: stateReached('On scene'),
      toResolution: stateReached('Resolved'),
    };
  }

  // Reports per hour for the last 24 hours (UTC hour buckets).
  perHour(sinceIso) {
    return this.db.prepare(`
      SELECT strftime('%Y-%m-%dT%H:00:00Z', createdAt) AS hour, COUNT(*) AS count
      FROM incidents WHERE createdAt >= ? GROUP BY hour ORDER BY hour
    `).all(sinceIso);
  }

  topLocations(limit = 5) {
    return this.db.prepare(`
      SELECT n.name AS name, COUNT(*) AS count FROM incidents i JOIN nodes n ON n.id = i.node
      GROUP BY i.node ORDER BY count DESC, n.name LIMIT ?
    `).all(limit);
  }

  escalations() {
    return this.db.prepare(`
      SELECT COALESCE(SUM(escalationCount), 0) AS total,
             SUM(CASE WHEN escalationCount > 0 THEN 1 ELSE 0 END) AS incidents,
             SUM(CASE WHEN escalationCount >= 3 AND state NOT IN ('Resolved','Cancelled') THEN 1 ELSE 0 END) AS manualActionOpen
      FROM incidents
    `).get();
  }

  unitUtilisation() {
    return this.db.prepare(`
      SELECT type,
             SUM(CASE WHEN enabled = 1 AND status = 'Available' THEN 1 ELSE 0 END) AS available,
             SUM(CASE WHEN enabled = 1 AND status = 'Busy' THEN 1 ELSE 0 END) AS busy,
             SUM(CASE WHEN enabled = 0 THEN 1 ELSE 0 END) AS disabled
      FROM units GROUP BY type ORDER BY type
    `).all();
  }

  // Completed jobs per unit, a simple workload measure.
  unitWorkload() {
    return this.db.prepare(`
      SELECT u.name, u.type, COUNT(a.id) AS jobs
      FROM units u LEFT JOIN assignments a ON a.unitId = u.id AND a.state = 'Resolved'
      GROUP BY u.id ORDER BY jobs DESC, u.name
    `).all();
  }

  hospitalOccupancy() {
    return this.db.prepare(`
      SELECT name, totalBeds, freeBeds FROM hospitals WHERE enabled = 1 ORDER BY name
    `).all();
  }
}

module.exports = StatsRepository;
