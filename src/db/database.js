const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

// Bump when schema.sql changes in a way old database files cannot pick up.
const SCHEMA_VERSION = 2;

function openDatabase(file) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  const db = new Database(file);
  db.pragma('foreign_keys = ON');
  if (file !== ':memory:') db.pragma('journal_mode = WAL');

  const version = db.pragma('user_version', { simple: true });
  const hasTables = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'nodes'"
  ).get();

  if (hasTables && version < SCHEMA_VERSION) {
    db.close();
    throw new Error(
      `Database ${file} uses an old schema. Run "npm run db:reset" to rebuild it with demo data.`
    );
  }

  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  db.pragma(`user_version = ${SCHEMA_VERSION}`);

  return db;
}

module.exports = { openDatabase, SCHEMA_VERSION };
