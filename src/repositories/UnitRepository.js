// better-sqlite3 is synchronous, which lets services wrap several repository
// calls in one atomic transaction (SDS 7.3).
class UnitRepository {
  constructor(db) {
    this.db = db;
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

  release(id) {
    this.db.prepare("UPDATE units SET status = 'Available' WHERE id = ?").run(id);
  }
}

module.exports = UnitRepository;
