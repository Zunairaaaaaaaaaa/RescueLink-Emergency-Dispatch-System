const { updateColumns } = require('./sqlHelpers');

// Only repositories touch the database (C-3, NFR-13). Queries are parameterized (NFR-8).
const PUBLIC_COLUMNS = 'id, name, email, role, unitId, enabled, createdAt';

const toPublic = (row) => row && { ...row, enabled: row.enabled === 1 };

class UserRepository {
  constructor(db) { this.db = db; }

  // Includes passwordHash and lockout fields; for AuthService only.
  findByEmailWithSecrets(email) {
    return this.db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  }

  findById(id) {
    return toPublic(this.db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = ?`).get(id));
  }

  findByUnitId(unitId) {
    return toPublic(this.db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE unitId = ?`).get(unitId));
  }

  findAll() {
    return this.db.prepare(`SELECT ${PUBLIC_COLUMNS} FROM users ORDER BY id`).all().map(toPublic);
  }

  create({ name, email, passwordHash, role, unitId = null }) {
    const result = this.db.prepare(`
      INSERT INTO users (name, email, passwordHash, role, unitId)
      VALUES (?, ?, ?, ?, ?)
    `).run(name, email, passwordHash, role, unitId);
    return this.findById(Number(result.lastInsertRowid));
  }

  update(id, fields) {
    return updateColumns(this.db, 'users', id, fields, ['name', 'email', 'role', 'unitId', 'enabled', 'passwordHash']);
  }

  recordFailedLogin(id, failedAttempts, lockedUntil) {
    this.db.prepare('UPDATE users SET failedAttempts = ?, lockedUntil = ? WHERE id = ?')
      .run(failedAttempts, lockedUntil, id);
  }

  clearFailedLogins(id) {
    this.db.prepare('UPDATE users SET failedAttempts = 0, lockedUntil = NULL WHERE id = ?').run(id);
  }
}

module.exports = UserRepository;
