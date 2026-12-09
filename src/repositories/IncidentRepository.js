class IncidentRepository {
  constructor(db) { this.db = db; }

  create({
    type, severity, node, description, reporterId = null, createdAt, deadlineAt = null,
    guestName = null, guestPhone = null, trackingCodeHash = null, reporterIp = null,
  }) {
    const result = this.db.prepare(`
      INSERT INTO incidents
        (type, severity, initialSeverity, node, description, reporterId, deadlineAt, createdAt, updatedAt,
         guestName, guestPhone, trackingCodeHash, reporterIp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(type, severity, severity, node, description, reporterId, deadlineAt, createdAt, createdAt,
      guestName, guestPhone, trackingCodeHash, reporterIp);
    return Number(result.lastInsertRowid);
  }

  findByTrackingHash(hash) {
    return this.db.prepare('SELECT * FROM incidents WHERE trackingCodeHash = ?').get(hash);
  }

  // Guest reports from one network address since a time (abuse limit).
  countByIpSince(ip, sinceIso) {
    return this.db.prepare('SELECT COUNT(*) AS n FROM incidents WHERE reporterIp = ? AND reporterId IS NULL AND createdAt >= ?')
      .get(ip, sinceIso).n;
  }

  countByPhoneSince(phone, sinceIso) {
    return this.db.prepare('SELECT COUNT(*) AS n FROM incidents WHERE guestPhone = ? AND createdAt >= ?')
      .get(phone, sinceIso).n;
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

  countOpenAtNode(node) {
    return this.db.prepare("SELECT COUNT(*) AS n FROM incidents WHERE node = ? AND state NOT IN ('Resolved','Cancelled')").get(node).n;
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

  setHospital(id, hospitalId) {
    this.db.prepare('UPDATE incidents SET hospitalId = ? WHERE id = ?').run(hospitalId, id);
  }

  escalate(id, severity, escalationCount, deadlineAt, updatedAt) {
    this.db.prepare(`
      UPDATE incidents SET severity = ?, escalationCount = ?, deadlineAt = ?, updatedAt = ? WHERE id = ?
    `).run(severity, escalationCount, deadlineAt, updatedAt, id);
  }

  // Open incidents still waiting for acceptance whose timer has run out.
  findOverdue(nowIso) {
    return this.db.prepare(`
      SELECT * FROM incidents
      WHERE deadlineAt IS NOT NULL AND deadlineAt <= ? AND state IN ('Reported','Assigned')
      ORDER BY deadlineAt, id
    `).all(nowIso);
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

  setRequirementAlerted(incidentId, requiredType, alerted) {
    this.db.prepare('UPDATE incident_requirements SET alerted = ? WHERE incidentId = ? AND requiredType = ?')
      .run(alerted ? 1 : 0, incidentId, requiredType);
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
