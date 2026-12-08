// Demonstration data only (C-10). Safe to run more than once.
const bcrypt = require('bcrypt');
const config = require('../config');
const { openDatabase } = require('./database');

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
    // Nodes 1-6 are A-F (Appendix D); 7-20 are the rest of the city
    const names = [...'ABCDEF', ...Array.from({ length: 14 }, (_, i) => `N${i + 1}`)];
    names.forEach((name, i) => insert('nodes', {
      id: i + 1, name,
      latitude: 33.6 + Math.floor(i / 5) * 0.01, longitude: 73.02 + (i % 5) * 0.012,
    }));
    const roads = [
      [1,2,4],[1,3,2],[2,3,1],[2,4,5],[3,4,8],[3,5,10],[4,5,2],[4,6,6],[5,6,3],
      // F-N1 is the only link to A-F, so Appendix D results stay the same
      [6,7,5],[7,8,4],[8,9,6],[9,10,3],[7,11,7],[8,12,5],[9,13,4],[10,14,6],
      [11,12,3],[12,13,5],[13,14,4],[11,15,6],[12,16,4],[13,17,5],[14,18,3],
      [15,16,5],[16,17,3],[17,18,6],[15,19,4],[18,20,5],[19,20,8],
    ];
    roads.forEach(([fromNode, toNode, travelSeconds]) =>
      insert('roads', { fromNode, toNode, travelSeconds }));

    const user = (name, email, role, unitId = null) =>
      insert('users', { name, email, role, unitId, passwordHash: hash });
    user('Demo Admin', 'admin@demo.test', 'Admin');
    user('Demo Dispatcher', 'dispatcher@demo.test', 'Dispatcher');
    user('Demo Citizen', 'citizen@demo.test', 'Citizen');

    [['AMB-1','Ambulance',1], ['AMB-2','Ambulance',14], ['FIRE-1','Fire Truck',8],
      ['FIRE-2','Fire Truck',19], ['POL-1','Police Vehicle',5], ['POL-2','Police Vehicle',17],
    ].forEach(([name, type, node]) => {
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
  console.log(seed(db, process.env.SEED_PASSWORD) ? 'Database seeded' : 'Already seeded');
  db.close();
}

module.exports = { seed };
