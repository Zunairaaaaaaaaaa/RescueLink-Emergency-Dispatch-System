const ACTIVE = "state NOT IN ('Resolved','Cancelled')";

const parse = (row) => row && { ...row, route: JSON.parse(row.route) };

class AssignmentRepository {
  constructor(db) { this.db = db; }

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
}

module.exports = AssignmentRepository;
