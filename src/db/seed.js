// Demonstration data only (C-10). Safe to run more than once.
const bcrypt = require('bcrypt');
const config = require('../config');
const { openDatabase } = require('./database');

// Grid position [x, y] of each node; converted to latitude/longitude below.
// Nodes 1-6 are A-F, the Appendix D verification graph.
const NODES = [
  ['A', 0, 1], ['B', 1, 0], ['C', 1, 2], ['D', 2, 1], ['E', 3, 2], ['F', 3, 0],
  ['North Gate', 4, 0], ['Market Square', 5, 0], ['Central Station', 6, 0],
  ['East Bridge', 7, 0], ['Old Town', 4, 1], ['Civic Center', 5, 1],
  ['Hill Park', 6, 1], ['Riverside', 7, 1], ['University', 4, 2],
  ['Garden Colony', 5, 2], ['Industrial Zone', 6, 2], ['Harbor Road', 7, 2],
  ['South Terminal', 4, 3], ['Lake View', 7, 3],
];

const ROADS = [
  [1, 2, 4], [1, 3, 2], [2, 3, 1], [2, 4, 5], [3, 4, 8], [3, 5, 10], [4, 5, 2], [4, 6, 6], [5, 6, 3],
  // F-North Gate is the only link to A-F, so Appendix D results stay the same
  [6, 7, 5], [7, 8, 4], [8, 9, 6], [9, 10, 3], [7, 11, 7], [8, 12, 5], [9, 13, 4], [10, 14, 6],
  [11, 12, 3], [12, 13, 5], [13, 14, 4], [11, 15, 6], [12, 16, 4], [13, 17, 5], [14, 18, 3],
  [15, 16, 5], [16, 17, 3], [17, 18, 6], [15, 19, 4], [18, 20, 5], [19, 20, 8],
];

const UNITS = [
  ['AMB-1', 'Ambulance', 1], ['AMB-2', 'Ambulance', 14], ['AMB-3', 'Ambulance', 16],
  ['FIRE-1', 'Fire Truck', 8], ['FIRE-2', 'Fire Truck', 19], ['FIRE-3', 'Fire Truck', 2],
  ['POL-1', 'Police Vehicle', 5], ['POL-2', 'Police Vehicle', 17],
];

function seed(db, password) {
  if (!password || password.length < 8) {
    throw new Error('Set SEED_PASSWORD (8+ characters) in .env');
  }
  if (db.prepare('SELECT 1 FROM nodes').get()) return false;
  const hash = bcrypt.hashSync(password, 10);
  const insert = (table, row) => {
    const keys = Object.keys(row);
    return db.prepare(`INSERT INTO ${table} (${keys}) VALUES (${keys.map((k) => `@${k}`)})`)
      .run(row).lastInsertRowid;
  };

  db.transaction(() => {
    NODES.forEach(([name, x, y], i) => insert('nodes', {
      id: i + 1, name, latitude: 33.72 - y * 0.009, longitude: 73.02 + x * 0.011,
    }));
    ROADS.forEach(([fromNode, toNode, travelSeconds]) =>
      insert('roads', { fromNode, toNode, travelSeconds }));

    const user = (name, email, role, unitId = null) =>
      insert('users', { name, email, role, unitId, passwordHash: hash });
    user('Demo Admin', 'admin@demo.test', 'Admin');
    user('Demo Dispatcher', 'dispatcher@demo.test', 'Dispatcher');
    user('Demo Citizen', 'citizen@demo.test', 'Citizen');

    UNITS.forEach(([name, type, node]) => {
      const id = insert('units', { name, type, homeNode: node, currentNode: node });
      user(`${name} Crew`, `${name.toLowerCase()}@demo.test`, 'Unit Crew', id);
    });

    insert('hospitals', { name: 'Demo General', node: 12, totalBeds: 20, freeBeds: 8 });
    insert('hospitals', { name: 'Demo City Care', node: 4, totalBeds: 10, freeBeds: 3 });
  })();
  return true;
}

if (require.main === module) {
  const db = openDatabase(config.dbFile);
  console.log(seed(db, config.seedPassword) ? 'Database seeded' : 'Already seeded');
  db.close();
}

module.exports = { seed };
