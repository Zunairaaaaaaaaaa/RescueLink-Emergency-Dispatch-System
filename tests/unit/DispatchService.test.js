
const { openDatabase } = require('../../src/db/database');
const { seed } = require('../../src/db/seed');

const UnitRepository = require('../../src/repositories/UnitRepository');
const RoadRepository = require('../../src/repositories/RoadRepository');

const {
  DispatchService,
  DispatchError
} = require('../../src/services/DispatchService');

describe('DispatchService', () => {
  let db;
  let dispatchService;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seed(db, 'test-password');

    dispatchService = new DispatchService(
      db,
      new UnitRepository(db),
      new RoadRepository(db)
    );

    db.prepare(`
      INSERT INTO incidents (
        type, severity, initialSeverity,
        node, description, reporterId
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      'Medical', 4, 4, 6,
      'Medical emergency', 3
    );
  });

  afterEach(() => {
    db.close();
  });

  test('selects the closest available ambulance', async () => {
    const result = await dispatchService.dispatch(1, 'Ambulance');

    expect(result.unitName).toBe('AMB-1');
    expect(result.etaSeconds).toBe(13);
    expect(result.state).toBe('Assigned');
  });

  test('marks the selected unit as busy', async () => {
    const result = await dispatchService.dispatch(1, 'Ambulance');

    const unit = db.prepare(
      'SELECT status FROM units WHERE id = ?'
    ).get(result.unitId);

    expect(unit.status).toBe('Busy');
  });

  test('updates the incident state', async () => {
    await dispatchService.dispatch(1, 'Ambulance');

    const incident = db.prepare(
      'SELECT state FROM incidents WHERE id = 1'
    ).get();

    expect(incident.state).toBe('Assigned');
  });

  test('rejects invalid unit types', async () => {
    await expect(
      dispatchService.dispatch(1, 'Helicopter')
    ).rejects.toThrow('Invalid emergency unit type');
  });

  test('rejects an already assigned incident', async () => {
    await dispatchService.dispatch(1, 'Ambulance');

    await expect(
      dispatchService.dispatch(1, 'Ambulance')
    ).rejects.toThrow('Incident is already assigned or closed');
  });

  test('rejects an incident that does not exist', async () => {
    await expect(
      dispatchService.dispatch(999, 'Ambulance')
    ).rejects.toThrow('Incident not found');
  });
});
