const ACTIVE = "state NOT IN ('Resolved','Cancelled')";

const parse = (row) => row && { ...row, route: JSON.parse(row.route) };

class AssignmentRepository {
  constructor(db) { this.db = db; }

  // The unique index oneActiveAssignment makes a second active assignment for
  // the same unit fail here even if a caller skipped the reservation (FR-15).
  create({ incidentId, unitId, requiredType, route, etaSeconds, assignedAt }) {
    const result = this.db.prepare(`
      INSERT INTO assignments (incidentId, unitId, requiredType, route, etaSeconds, assignedAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(incidentId, unitId, requiredType, JSON.stringify(route), etaSeconds, assignedAt, assignedAt);
    return Number(result.lastInsertRowid);
  }

  findById(id) {
    return parse(this.db.prepare('SELECT * FROM assignments WHERE id = ?').get(id));
  }

  findByIncident(incidentId) {
    return this.db.prepare(`
      SELECT a.*, u.name AS unitName, u.type AS unitType
      FROM assignments a JOIN units u ON u.id = a.unitId
      WHERE a.incidentId = ? ORDER BY a.id
    `).all(incidentId).map(parse);
  }

  findActiveByIncident(incidentId) {
    return this.db.prepare(`SELECT * FROM assignments WHERE incidentId = ? AND ${ACTIVE} ORDER BY id`)
      .all(incidentId).map(parse);
  }

  findActiveByUnit(unitId) {
    return parse(this.db.prepare(`SELECT * FROM assignments WHERE unitId = ? AND ${ACTIVE}`).get(unitId));
  }

  setState(id, state, updatedAt) {
    this.db.prepare('UPDATE assignments SET state = ?, updatedAt = ? WHERE id = ?').run(state, updatedAt, id);
  }

  // Conditional change: fails if another request already moved the assignment.
  transition(id, from, to, updatedAt) {
    const acceptedAt = to === 'En route' ? updatedAt : null;
    return this.db.prepare(`
      UPDATE assignments SET state = ?, updatedAt = ?, acceptedAt = COALESCE(?, acceptedAt)
      WHERE id = ? AND state = ?
    `).run(to, updatedAt, acceptedAt, id, from).changes === 1;
  }

  updateRoute(id, route, etaSeconds) {
    this.db.prepare('UPDATE assignments SET route = ?, etaSeconds = ? WHERE id = ?')
      .run(JSON.stringify(route), etaSeconds, id);
  }

  findByState(state) {
    return this.db.prepare('SELECT * FROM assignments WHERE state = ? ORDER BY id').all(state).map(parse);
  }
}

module.exports = AssignmentRepository;
