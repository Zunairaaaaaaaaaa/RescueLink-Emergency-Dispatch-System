// Async so that PostgreSQL can be added later (NFR-18)
class RoadRepository {
  constructor(db) { this.db = db; }

  async findEnabled() {
    return this.db.prepare('SELECT * FROM roads WHERE enabled = 1').all()
      .map((road) => ({ ...road, enabled: true }));
  }
}

module.exports = RoadRepository;
