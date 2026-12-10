const { openDatabase } = require('../../src/db/database');
const { seed } = require('../../src/db/seed');
const { createContainer } = require('../../src/container');
const { requiredUnitTypes } = require('../../src/models/unitRequirements');
const { PASSWORD, testConfig } = require('../helpers');

// Seed map, from node F (6): AMB-1 13s, AMB-3 18s, AMB-2 23s;
// FIRE-1 9s, FIRE-3 11s; POL-1 3s.
describe('DispatchService', () => {
  let db;
  let repos;
  let dispatch;
  let clock;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seed(db, PASSWORD);
    clock = Date.parse('2026-12-01T10:00:00Z');
    const container = createContainer({ db, config: testConfig, now: () => clock, autoDispatch: false });
    repos = container.repositories;
    dispatch = container.services.dispatch;
  });

  afterEach(() => db.close());

  const unitId = (name) => db.prepare('SELECT id FROM units WHERE name = ?').get(name).id;
  const disableUnits = (...names) => names.forEach((name) =>
    db.prepare('UPDATE units SET enabled = 0 WHERE name = ?').run(name));

  function addIncident({ type = 'Medical', severity = 3, node = 6, secondsAgo = 0 } = {}) {
    const createdAt = new Date(clock - secondsAgo * 1000).toISOString();
    const id = repos.incidents.create({ type, severity, node, description: 'Test incident', reporterId: 3, createdAt });
    requiredUnitTypes(type, severity).forEach((t) => repos.incidents.addRequirement(id, t));
    return id;
  }

  describe('dispatchIncident (UC-4)', () => {
    it('assigns the nearest ambulance with its Dijkstra route', () => {
      const id = addIncident();
      const { assigned, unavailable } = dispatch.dispatchIncident(id);

      expect(unavailable).toEqual([]);
      expect(assigned).toEqual([expect.objectContaining({
        unitName: 'AMB-1', requiredType: 'Ambulance', etaSeconds: 13, route: [1, 3, 2, 4, 5, 6], state: 'Assigned',
      })]);
      expect(repos.units.findById(unitId('AMB-1')).status).toBe('Busy');
      expect(repos.incidents.findById(id).state).toBe('Assigned');
      expect(repos.assignments.findById(assigned[0].assignmentId)).toMatchObject({
        incidentId: id, route: [1, 3, 2, 4, 5, 6], assignedAt: '2026-12-01T10:00:00.000Z',
      });
    });

    it('logs the assignment and the state change', () => {
      const id = addIncident();
      dispatch.dispatchIncident(id);
      const events = repos.events.findByIncident(id);
      expect(events.map((e) => e.eventType)).toEqual(['UNIT_ASSIGNED', 'STATE_CHANGED']);
      expect(JSON.parse(events[0].newValue)).toMatchObject({ unitName: 'AMB-1', etaSeconds: 13 });
      expect(events.every((e) => e.actor === 'System')).toBe(true);
    });

    it('assigns one unit per required type (FR-5)', () => {
      const id = addIncident({ type: 'Road Accident', severity: 5 });
      const { assigned } = dispatch.dispatchIncident(id);
      expect(assigned.map((a) => [a.requiredType, a.unitName, a.etaSeconds])).toEqual([
        ['Ambulance', 'AMB-1', 13],
        ['Police Vehicle', 'POL-1', 3],
        ['Fire Truck', 'FIRE-1', 9],
      ]);
    });

    it('keeps an unavailable type pending and fills it later (UC-4 A1)', () => {
      disableUnits('POL-1', 'POL-2');
      const id = addIncident({ type: 'Road Accident', severity: 3 });

      const first = dispatch.dispatchIncident(id);
      expect(first.assigned.map((a) => a.requiredType)).toEqual(['Ambulance']);
      expect(first.unavailable).toEqual(['Police Vehicle']);
      expect(repos.incidents.findById(id).state).toBe('Assigned');
      expect(repos.incidents.findPendingRequirements(id).map((r) => r.requiredType)).toEqual(['Police Vehicle']);

      db.prepare("UPDATE units SET enabled = 1 WHERE name = 'POL-2'").run();
      const second = dispatch.dispatchIncident(id);
      expect(second.assigned.map((a) => a.unitName)).toEqual(['POL-2']);
      expect(repos.incidents.findPendingRequirements(id)).toEqual([]);
    });

    it('logs "no unit available" once, not on every retry', () => {
      disableUnits('AMB-1', 'AMB-2', 'AMB-3');
      const id = addIncident();
      dispatch.dispatchIncident(id);
      dispatch.dispatchIncident(id);
      dispatch.dispatchIncident(id);
      const noUnit = repos.events.findByIncident(id).filter((e) => e.eventType === 'NO_UNIT_AVAILABLE');
      expect(noUnit).toHaveLength(1);
      expect(repos.incidents.findById(id).state).toBe('Reported');
    });

    it('treats unreachable units as unavailable (UC-4 A2)', () => {
      disableUnits('AMB-2', 'AMB-3');
      db.prepare('UPDATE roads SET enabled = 0 WHERE fromNode = 6 AND toNode = 7').run();
      const id = addIncident({ node: 20 });
      expect(dispatch.dispatchIncident(id)).toMatchObject({ assigned: [], unavailable: ['Ambulance'] });
      const event = repos.events.findByIncident(id)[0];
      expect(JSON.parse(event.newValue).reason).toBe('No free unit of this type can reach the incident');
    });

    it('rejects closed or missing incidents', () => {
      const id = addIncident();
      db.prepare("UPDATE incidents SET state = 'Cancelled' WHERE id = ?").run(id);
      expect(() => dispatch.dispatchIncident(id)).toThrow('already resolved or cancelled');
      expect(() => dispatch.dispatchIncident(999)).toThrow('Incident not found');
    });
  });

  describe('safe allocation (FR-15, SDS 7.3)', () => {
    it('falls back to the next candidate when the nearest was taken meanwhile', () => {
      const id = addIncident();
      const candidates = dispatch.findCandidates('Ambulance', 6);
      expect(candidates.map((c) => c.unit.name)).toEqual(['AMB-1', 'AMB-3', 'AMB-2']);

      repos.units.reserve(unitId('AMB-1')); // someone else grabs it first
      const result = dispatch.reserveFirst(id, 'Ambulance', candidates, 'System');
      expect(result.unitName).toBe('AMB-3');
    });

    it('gives a single free unit to only one of two simultaneous incidents', async () => {
      disableUnits('AMB-2', 'AMB-3');
      const a = addIncident();
      const b = addIncident();
      const results = await Promise.all([a, b].map((id) => Promise.resolve().then(() => dispatch.dispatchIncident(id))));

      expect(results.flatMap((r) => r.assigned)).toHaveLength(1);
      const active = db.prepare("SELECT COUNT(*) AS n FROM assignments WHERE unitId = ? AND state = 'Assigned'")
        .get(unitId('AMB-1')).n;
      expect(active).toBe(1);
    });

    it('database refuses a second active assignment for the same unit', () => {
      const a = addIncident();
      const b = addIncident();
      dispatch.dispatchIncident(a);
      expect(() => repos.assignments.create({
        incidentId: b, unitId: unitId('AMB-1'), requiredType: 'Ambulance', route: [1], etaSeconds: 0, assignedAt: 'x',
      })).toThrow(/UNIQUE/);
    });
  });

  describe('dispatchCycle (UC-4 A3)', () => {
    it('gives a scarce unit to the higher-priority incident', () => {
      disableUnits('AMB-2', 'AMB-3');
      const older = addIncident({ severity: 2, secondsAgo: 60 });
      const urgent = addIncident({ severity: 5 });

      dispatch.dispatchCycle();
      expect(repos.incidents.findById(urgent).state).toBe('Assigned');
      expect(repos.incidents.findById(older).state).toBe('Reported');
    });

    it('skips incidents with nothing pending', () => {
      const id = addIncident();
      dispatch.dispatchCycle();
      expect(dispatch.dispatchCycle()).toEqual([]);
      expect(repos.assignments.findByIncident(id)).toHaveLength(1);
    });
  });
});
