const { updateColumns, insertRow } = require('./sqlHelpers');

class RoadRepository {
  constructor(db) { this.db = db; }

  findAll() {
    return this.db.prepare('SELECT * FROM roads ORDER BY id').all().map((road) => ({ ...road, enabled: road.enabled === 1 }));
  }

  findById(id) {
    const road = this.db.prepare('SELECT * FROM roads WHERE id = ?').get(id);
    return road && { ...road, enabled: road.enabled === 1 };
  }

  // Either direction, since roads are two-way.
  findBetween(a, b) {
    return this.db.prepare('SELECT * FROM roads WHERE (fromNode = ? AND toNode = ?) OR (fromNode = ? AND toNode = ?)').get(a, b, b, a);
  }

  create({ fromNode, toNode, travelSeconds }) {
    return insertRow(this.db, 'roads', { fromNode, toNode, travelSeconds });
  }

  update(id, fields) {
    return updateColumns(this.db, 'roads', id, fields, ['travelSeconds', 'enabled']);
  }

  // Roads that are enabled and whose two end nodes are enabled.
  findEnabled() {
    return this.db.prepare(`
      SELECT r.* FROM roads r
      JOIN nodes a ON a.id = r.fromNode AND a.enabled = 1
      JOIN nodes b ON b.id = r.toNode AND b.enabled = 1
      WHERE r.enabled = 1
    `).all().map((road) => ({ ...road, enabled: true }));
  }
}

module.exports = RoadRepository;
