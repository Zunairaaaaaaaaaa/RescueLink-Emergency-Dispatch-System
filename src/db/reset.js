// Deletes the local SQLite file and rebuilds it with demo data.
const fs = require('fs');
const config = require('../config');
const { openDatabase } = require('./database');
const { seed } = require('./seed');

for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(config.dbFile + suffix, { force: true });
}

const db = openDatabase(config.dbFile);
seed(db, config.seedPassword, { fleetPerNode: config.fleetPerNode });
db.close();
console.log(`Database reset: ${config.dbFile}`);
