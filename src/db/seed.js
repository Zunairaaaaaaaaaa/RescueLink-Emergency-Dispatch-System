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

function insertRow(db, table, row) {
  const keys = Object.keys(row);
  return db.prepare(`INSERT INTO ${table} (${keys}) VALUES (${keys.map((k) => `@${k}`)})`)
    .run(row).lastInsertRowid;
}

function addCrew(db, unitName, unitId, passwordHash) {
  const email = `${unitName.toLowerCase()}@demo.test`;
  if (db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(email)) return;
  insertRow(db, 'users', { name: `${unitName} Crew`, email, role: 'Unit Crew', unitId, passwordHash });
}

// Extra hospitals for the larger demo fleet, spread across the map. Added by
// topUpHospitals (server start, reset, npm run seed), never in tests.
const EXTRA_HOSPITALS = [
  ['Demo G-11 Medical Centre', 1, 25],
  ['Demo F-7 Hospital', 7, 25],
  ['Demo Bari Imam Clinic', 10, 15],
  ['Demo Rawal Hospital', 14, 20],
  ['Demo Faizabad Trauma Centre', 16, 30],
  ['Demo Park Road Hospital', 18, 20],
  ['Demo I-10 Hospital', 19, 25],
];

// Adds each extra hospital whose name is not taken yet (an admin may have
// renamed or disabled it; that is respected). Returns how many were added.
function topUpHospitals(db) {
  const exists = db.prepare('SELECT 1 FROM hospitals WHERE name = ? COLLATE NOCASE');
  const nodeOk = db.prepare('SELECT 1 FROM nodes WHERE id = ? AND enabled = 1');
  return db.transaction(() => EXTRA_HOSPITALS.filter(([name, node, beds]) => {
    if (exists.get(name) || !nodeOk.get(node)) return false;
    insertRow(db, 'hospitals', { name, node, totalBeds: beds, freeBeds: beds });
    return true;
  }).length)();
}

const NAME_PREFIX = { Ambulance: 'AMB', 'Fire Truck': 'FIRE', 'Police Vehicle': 'POL' };

// Adds units (each with a crew login) until every enabled node has at least
// fleetPerNode[type] of each type based there, e.g. { Ambulance: 5 }.
// Never removes units. Returns how many of each type were added.
function addFleet(db, fleetPerNode, getPasswordHash) {
  const taken = new Set(db.prepare('SELECT name FROM units').all().map((u) => u.name.toUpperCase()));
  const nodes = db.prepare('SELECT id FROM nodes WHERE enabled = 1 ORDER BY id').all();
  const count = db.prepare('SELECT COUNT(*) AS n FROM units WHERE type = ? AND homeNode = ?');
  const added = {};

  for (const [type, perNode] of Object.entries(fleetPerNode)) {
    const prefix = NAME_PREFIX[type];
    let number = 1;
    added[type] = 0;
    for (const { id: node } of nodes) {
      for (let have = count.get(type, node).n; have < perNode; have += 1) {
        while (taken.has(`${prefix}-${number}`)) number += 1;
        const name = `${prefix}-${number}`;
        taken.add(name);
        const id = insertRow(db, 'units', { name, type, homeNode: node, currentNode: node });
        addCrew(db, name, id, getPasswordHash());
        added[type] += 1;
      }
    }
  }
  return added;
}

// With no fleetPerNode only the base fleet above is created, which the tests
// are written against.
function seed(db, password, { fleetPerNode = {} } = {}) {
  if (!password || password.length < 8) {
    throw new Error('Set SEED_PASSWORD (8+ characters) in .env');
  }
  if (db.prepare('SELECT 1 FROM nodes').get()) return false;
  const hash = bcrypt.hashSync(password, 10);
  const insert = (table, row) => insertRow(db, table, row);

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
    addFleet(db, fleetPerNode, () => hash);

    insert('hospitals', { name: 'Demo General', node: 12, totalBeds: 20, freeBeds: 8 });
    insert('hospitals', { name: 'Demo City Care', node: 4, totalBeds: 10, freeBeds: 3 });
  })();
  return true;
}

// Brings an already seeded database up to the configured fleet size without
// touching existing incidents or units.
function topUpFleet(db, password, fleetPerNode) {
  if (!password || password.length < 8) return {};
  let hash = null;
  const getHash = () => { hash = hash || bcrypt.hashSync(password, 10); return hash; };
  return db.transaction(() => addFleet(db, fleetPerNode, getHash))();
}

// One log line, e.g. "Added 12 Ambulance, 40 Fire Truck", or '' when nothing was added.
function describeAdded(added) {
  return Object.entries(added).filter(([, n]) => n > 0).map(([type, n]) => `${n} ${type}`).join(', ');
}

if (require.main === module) {
  const db = openDatabase(config.dbFile);
  const { fleetPerNode } = config;
  console.log(seed(db, config.seedPassword, { fleetPerNode }) ? 'Database seeded' : 'Already seeded');
  const added = describeAdded(topUpFleet(db, config.seedPassword, fleetPerNode));
  if (added) console.log(`Added ${added} units`);
  const hospitals = topUpHospitals(db);
  if (hospitals) console.log(`Added ${hospitals} hospitals`);
  db.close();
}

module.exports = { seed, topUpFleet, topUpHospitals, describeAdded };
