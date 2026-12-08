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

  it('lets only one of two requests reserve a unit', async () => {
    const units = new UnitRepository(db);
    const [unit] = await units.findAvailable('Ambulance');
    const results = await Promise.all([units.reserve(unit.id), units.reserve(unit.id)]);
    expect(results.sort()).toEqual([false, true]);
  });
});
