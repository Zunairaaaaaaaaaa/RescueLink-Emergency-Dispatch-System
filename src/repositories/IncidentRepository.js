class IncidentRepository {
  constructor(db) { this.db = db; }

  create({ type, severity, node, description, reporterId, createdAt, deadlineAt = null }) {
    const result = this.db.prepare(`
      INSERT INTO incidents
        (type, severity, initialSeverity, node, description, reporterId, deadlineAt, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(type, severity, severity, node, description, reporterId, deadlineAt, createdAt, createdAt);
    return Number(result.lastInsertRowid);
  }

  findById(id) {
    return this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id);
  }

  findByReporter(reporterId) {
    return this.db.prepare('SELECT * FROM incidents WHERE reporterId = ? ORDER BY createdAt DESC, id DESC')
      .all(reporterId);
  }

  findAll({ state } = {}) {
    if (state) {
      return this.db.prepare('SELECT * FROM incidents WHERE state = ? ORDER BY createdAt DESC, id DESC').all(state);
    }
    return this.db.prepare('SELECT * FROM incidents ORDER BY createdAt DESC, id DESC').all();
  }

  findOpen() {
    return this.db.prepare(`
      SELECT * FROM incidents WHERE state NOT IN ('Resolved','Cancelled') ORDER BY createdAt, id
    `).all();
  }

  countByReporterSince(reporterId, sinceIso) {
    return this.db.prepare('SELECT COUNT(*) AS n FROM incidents WHERE reporterId = ? AND createdAt >= ?')
      .get(reporterId, sinceIso).n;
  }

  // Conditional update: only succeeds if the state is still `from`, so two
  // concurrent changes cannot both apply.
  updateState(id, from, to, updatedAt) {
    return this.db.prepare('UPDATE incidents SET state = ?, updatedAt = ? WHERE id = ? AND state = ?')
      .run(to, updatedAt, id, from).changes === 1;
  }

  setDeadline(id, deadlineAt) {
    this.db.prepare('UPDATE incidents SET deadlineAt = ? WHERE id = ?').run(deadlineAt, id);
  }

  addRequirement(incidentId, requiredType) {
    this.db.prepare('INSERT INTO incident_requirements (incidentId, requiredType) VALUES (?, ?)')
      .run(incidentId, requiredType);
  }

  findRequirements(incidentId) {
    return this.db.prepare('SELECT * FROM incident_requirements WHERE incidentId = ? ORDER BY id').all(incidentId);
  }

  // Requirements with no non-cancelled assignment (UC-4 A1).
  findPendingRequirements(incidentId) {
    return this.db.prepare(`
      SELECT r.* FROM incident_requirements r
      WHERE r.incidentId = ?
        AND NOT EXISTS (
          SELECT 1 FROM assignments a
          WHERE a.incidentId = r.incidentId AND a.requiredType = r.requiredType AND a.state <> 'Cancelled'
        )
      ORDER BY r.id
    `).all(incidentId);
  }
}

module.exports = IncidentRepository;
