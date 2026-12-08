
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

function openDatabase(file) {
  const directory = path.dirname(file);

  if (file !== ':memory:') {
    fs.mkdirSync(directory, { recursive: true });
  }

  const db = new Database(file);

  db.pragma('foreign_keys = ON');

  const schema = fs.readFileSync(
    path.join(__dirname, 'schema.sql'),
    'utf8'
  );

  db.exec(schema);

  return db;
}

module.exports = { openDatabase };
