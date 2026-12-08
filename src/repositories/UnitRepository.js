
class UnitRepository {
  constructor(db) {
    this.db = db;
  }

  async findAvailable(type) {
    return this.db.prepare(`
      SELECT *
      FROM units
      WHERE type = ?
      AND status = 'Available'
      AND enabled = 1
    `).all(type);
  }

  async reserve(id) {
    const result = this.db.prepare(`
      UPDATE units
      SET status = 'Busy'
      WHERE id = ?
      AND status = 'Available'
      AND enabled = 1
    `).run(id);

    return result.changes === 1;
  }
}

module.exports = UnitRepository;
