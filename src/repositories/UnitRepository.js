const { updateColumns, insertRow } = require('./sqlHelpers');

// better-sqlite3 is synchronous, which lets services wrap several repository
// calls in one atomic transaction (SDS 7.3).
class UnitRepository {
  constructor(db) {
    this.db = db;
  }

  // All units with the coordinates of the node they are at.
  findAllWithPosition() {
    return this.db.prepare(`
      SELECT u.*, n.name AS nodeName, n.latitude, n.longitude
      FROM units u JOIN nodes n ON n.id = u.currentNode
      ORDER BY u.type, u.name
    `).all().map((unit) => ({ ...unit, enabled: unit.enabled === 1 }));
  }

  create({ name, type, homeNode }) {
    return insertRow(this.db, 'units', { name, type, homeNode, currentNode: homeNode });
  }

  update(id, fields) {
    return updateColumns(this.db, 'units', id, fields, ['name', 'type', 'homeNode', 'enabled']);
  }

  findByName(name) {
    return this.db.prepare('SELECT * FROM units WHERE name = ? COLLATE NOCASE').get(name);
  }

  countAtNode(node) {
    return this.db.prepare('SELECT COUNT(*) AS n FROM units WHERE enabled = 1 AND (currentNode = ? OR homeNode = ?)').get(node, node).n;
  }

  findById(id) {
    return this.db.prepare('SELECT * FROM units WHERE id = ?').get(id);
  }

  findAvailable(type) {
    return this.db.prepare(`
      SELECT *
      FROM units
      WHERE type = ?
      AND status = 'Available'
      AND enabled = 1
    `).all(type);
  }

  // Conditional update: succeeds for exactly one caller (FR-15).
  reserve(id) {
    const result = this.db.prepare(`
      UPDATE units
      SET status = 'Busy'
      WHERE id = ?
      AND status = 'Available'
      AND enabled = 1
    `).run(id);

    return result.changes === 1;
  }

  // Free, enabled units that are not at their home node.
  findAwayFromHome() {
    return this.db.prepare(`
      SELECT * FROM units WHERE enabled = 1 AND status = 'Available' AND currentNode <> homeNode ORDER BY id
    `).all();
  }

  setCurrentNode(id, node) {
    this.db.prepare('UPDATE units SET currentNode = ? WHERE id = ?').run(node, id);
  }

  release(id) {
    this.db.prepare("UPDATE units SET status = 'Available' WHERE id = ?").run(id);
  }
}

module.exports = UnitRepository;
