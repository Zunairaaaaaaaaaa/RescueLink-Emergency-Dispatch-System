// Append-only audit trail (FR-12, NFR-17). There is no update or delete.
const asText = (value) => {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
};

class EventLogRepository {
  constructor(db) { this.db = db; }

  record({ eventType, actor, incidentId = null, oldValue = null, newValue = null, timestamp }) {
    this.db.prepare(`
      INSERT INTO event_log (timestamp, eventType, actor, incidentId, oldValue, newValue)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(timestamp, eventType, actor, incidentId, asText(oldValue), asText(newValue));
  }

  findByIncident(incidentId) {
    return this.db.prepare('SELECT * FROM event_log WHERE incidentId = ? ORDER BY timestamp, id').all(incidentId);
  }

  // UC-10 filters; every condition is a bound parameter (NFR-8).
  search({ incidentId, eventType, actor, from, to, limit = 200 } = {}) {
    const where = [];
    const params = [];
    if (incidentId) { where.push('incidentId = ?'); params.push(incidentId); }
    if (eventType) { where.push('eventType = ?'); params.push(eventType); }
    if (actor) { where.push('actor LIKE ?'); params.push(`%${actor}%`); }
    if (from) { where.push('timestamp >= ?'); params.push(from); }
    if (to) { where.push('timestamp <= ?'); params.push(to); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.db.prepare(`SELECT * FROM event_log ${clause} ORDER BY timestamp DESC, id DESC LIMIT ?`)
      .all(...params, limit);
  }
}

module.exports = EventLogRepository;
