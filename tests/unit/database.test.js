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
