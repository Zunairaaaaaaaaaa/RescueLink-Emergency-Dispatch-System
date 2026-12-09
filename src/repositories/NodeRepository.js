const toNode = (row) => row && { ...row, enabled: row.enabled === 1 };

class NodeRepository {
  constructor(db) { this.db = db; }

  findById(id) {
    return toNode(this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id));
  }

  findAll({ enabledOnly = false } = {}) {
    const sql = enabledOnly
      ? 'SELECT * FROM nodes WHERE enabled = 1 ORDER BY id'
      : 'SELECT * FROM nodes ORDER BY id';
    return this.db.prepare(sql).all().map(toNode);
  }
}

module.exports = NodeRepository;
