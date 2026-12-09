// Demonstration data only (C-10). Safe to run more than once.
const bcrypt = require('bcrypt');
const config = require('../config');
const { openDatabase } = require('./database');

// Demo locations placed at approximate real Islamabad positions so the live
// map can sit on real street tiles. Routing still uses only this fixed graph
// (SRS C-5). Nodes 1-6 are A-F, the Appendix D verification graph.
const NODES = [
  ['A · G-11 Markaz', 33.6685, 72.9960],
  ['B · F-10 Markaz', 33.6950, 73.0125],
  ['C · H-11 Bahria University', 33.6540, 73.0150],
  ['D · G-9 Markaz', 33.6870, 73.0320],
  ['E · H-9 Itwar Bazaar', 33.6655, 73.0505],
  ['F · F-8 Markaz', 33.7095, 73.0380],
  ['F-7 Jinnah Super', 33.7208, 73.0565],
  ['F-6 Super Market', 33.7297, 73.0752],
  ['Diplomatic Enclave', 33.7225, 73.1010],
  ['Bari Imam', 33.7425, 73.1160],
  ['G-7 Sitara Market', 33.6960, 73.0690],
  ['G-6 Aabpara', 33.7060, 73.0880],
  ['Serena Chowk', 33.7110, 73.1000],
  ['Rawal Lake View', 33.7000, 73.1230],
  ['I-8 Markaz', 33.6670, 73.0780],
  ['Faizabad Interchange', 33.6620, 73.0840],
  ['Chak Shahzad', 33.6720, 73.1150],
  ['Park Road', 33.6830, 73.1380],
  ['I-10 Markaz', 33.6460, 73.0440],
  ['Koral Chowk', 33.6500, 73.1300],
];

const ROADS = [
  [1, 2, 4], [1, 3, 2], [2, 3, 1], [2, 4, 5], [3, 4, 8], [3, 5, 10], [4, 5, 2], [4, 6, 6], [5, 6, 3],
  // F-8 Markaz to F-7 is the only link to A-F, so Appendix D results stay the same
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
    NODES.forEach(([name, latitude, longitude], i) => insert('nodes', { id: i + 1, name, latitude, longitude }));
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
