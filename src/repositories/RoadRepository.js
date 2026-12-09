class RoadRepository {
  constructor(db) { this.db = db; }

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
