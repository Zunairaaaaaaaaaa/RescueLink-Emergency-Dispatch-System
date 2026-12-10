const { openDatabase } = require('../../src/db/database');
const { seed } = require('../../src/db/seed');
const RoadRepository = require('../../src/repositories/RoadRepository');
const UnitRepository = require('../../src/repositories/UnitRepository');
const Dijkstra = require('../../src/services/Dijkstra');

describe('database', () => {
  let db;
  beforeAll(() => { db = openDatabase(':memory:'); seed(db, 'test-password'); });
  afterAll(() => db.close());

  it('seeds once, with 20 nodes', () => {
    expect(seed(db, 'test-password')).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM nodes').get().n).toBe(20);
  });

  it('has a connected graph that keeps the Appendix D result', async () => {
    const dijkstra = new Dijkstra(await new RoadRepository(db).findEnabled());
    expect(dijkstra.shortestPath(1, 6).seconds).toBe(13);
    for (let node = 2; node <= 20; node += 1) {
      expect(dijkstra.shortestPath(1, node)).not.toBeNull();
    }
  });

  it('seeds and tops up a fleet of every unit type at every node', () => {
    const { topUpFleet, describeAdded } = require('../../src/db/seed');
    const FLEET = { Ambulance: 5, 'Fire Truck': 2, 'Police Vehicle': 2 };
    const counts = (d, type) => d.prepare(
      'SELECT n.id, COUNT(u.id) AS n FROM nodes n LEFT JOIN units u ON u.homeNode = n.id AND u.type = ? GROUP BY n.id',
    ).all(type).map((r) => r.n);

    const fleet = openDatabase(':memory:');
    seed(fleet, 'test-password', { fleetPerNode: FLEET });
    for (const [type, n] of Object.entries(FLEET)) expect(counts(fleet, type)).toEqual(Array(20).fill(n));
    expect(fleet.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'Unit Crew'").get().n).toBe(180);
    expect(fleet.prepare("SELECT 1 FROM users WHERE email = 'fire-40@demo.test'").get()).toBeTruthy();
    expect(describeAdded(topUpFleet(fleet, 'test-password', FLEET))).toBe('');
    fleet.close();

    // An existing base-fleet database is topped up without touching the original units
    const old = openDatabase(':memory:');
    seed(old, 'test-password');
    old.prepare('UPDATE nodes SET enabled = 0 WHERE id = 20').run();
    // 19 enabled nodes; AMB-1..3, FIRE-1..3 and POL-1..2 are already there
    expect(topUpFleet(old, 'test-password', FLEET)).toEqual({ Ambulance: 92, 'Fire Truck': 35, 'Police Vehicle': 36 });
    expect(counts(old, 'Ambulance').slice(0, 19)).toEqual(Array(19).fill(5));
    expect(counts(old, 'Fire Truck')[19]).toBe(0); // disabled node gets none
    expect(old.prepare('SELECT name FROM units WHERE id <= 8 ORDER BY id').all().map((u) => u.name))
      .toEqual(['AMB-1', 'AMB-2', 'AMB-3', 'FIRE-1', 'FIRE-2', 'FIRE-3', 'POL-1', 'POL-2']);
    old.close();
  });

  it('adds the extra demo hospitals once, respecting admin changes', () => {
    const { topUpHospitals } = require('../../src/db/seed');
    const h = openDatabase(':memory:');
    seed(h, 'test-password');
    h.prepare('UPDATE nodes SET enabled = 0 WHERE id = 19').run(); // I-10 Markaz
    expect(topUpHospitals(h)).toBe(6); // 7 extra, minus the one on a disabled node
    expect(topUpHospitals(h)).toBe(0);
    expect(h.prepare('SELECT COUNT(*) AS n FROM hospitals').get().n).toBe(8);
    expect(h.prepare("SELECT freeBeds, totalBeds FROM hospitals WHERE name = 'Demo Faizabad Trauma Centre'").get())
      .toEqual({ freeBeds: 30, totalBeds: 30 });
    h.close();
  });

  it('refuses to open a database file with an old schema', () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const Database = require('better-sqlite3');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rescuelink-'));
    const file = path.join(dir, 'old.db');
    const old = new Database(file);
    old.exec('CREATE TABLE nodes (id INTEGER PRIMARY KEY)');
    old.close();
    expect(() => openDatabase(file)).toThrow('npm run db:reset');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('lets only one of two requests reserve a unit', async () => {
    const units = new UnitRepository(db);
    const [unit] = await units.findAvailable('Ambulance');
    const results = await Promise.all([units.reserve(unit.id), units.reserve(unit.id)]);
    expect(results.sort()).toEqual([false, true]);
  });
});
