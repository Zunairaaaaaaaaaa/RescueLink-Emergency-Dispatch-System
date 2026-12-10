const { openDatabase } = require('../../src/db/database');
const { seed } = require('../../src/db/seed');
const { createContainer } = require('../../src/container');
const { PASSWORD, testConfig } = require('../helpers');

// What happens around a job: patient discharge frees hospital beds, units
// drive back to base, demo auto-accept, and when manual action is "open".
// Map: AMB-1 is based at A (1). A to F (6) is A-C-B-D-E-F, 13 s.
// From F the nearest hospital is Demo City Care at D (3 of 10 beds free).
const CITIZEN = { id: 3, name: 'Demo Citizen', role: 'Citizen' };
const AMB1_CREW = { id: 4, name: 'AMB-1 Crew', role: 'Unit Crew', unitId: 1 };

describe('job lifecycle around dispatch', () => {
  let db;
  let container;
  let repos;
  let services;
  let clock;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seed(db, PASSWORD);
    clock = Date.parse('2026-12-01T10:00:00Z');
    container = createContainer({ db, config: testConfig, now: () => clock, autoDispatch: false });
    ({ repositories: repos, services } = container);
  });

  afterEach(() => db.close());

  const advance = (seconds) => { clock += seconds * 1000; };
  const amb1 = () => repos.units.findById(1);
  const cityCare = () => repos.hospitals.findByName('Demo City Care');

  async function report(node = 6, type = 'Medical') {
    const { id } = await services.incidents.createIncident(CITIZEN, { type, severity: 3, node, description: 'Test job' });
    services.dispatch.dispatchIncident(id);
    return id;
  }

  // AMB-1 crew accepts, drives to F, arrives and finishes the job.
  async function completeJobAtF() {
    const id = await report();
    const [assignment] = repos.assignments.findActiveByIncident(id);
    expect(assignment.unitId).toBe(1);
    services.assignments.updateStatus(AMB1_CREW, assignment.id, { state: 'En route' });
    services.simulator.tick(13);
    services.assignments.updateStatus(AMB1_CREW, assignment.id, { state: 'On scene' });
    services.assignments.updateStatus(AMB1_CREW, assignment.id, { state: 'Resolved' });
    return id;
  }

  describe('patient discharge', () => {
    it('keeps the bed for the stay, then frees it once', async () => {
      const id = await completeJobAtF();
      expect(repos.incidents.findById(id)).toMatchObject({ state: 'Resolved', hospitalId: cityCare().id });
      expect(cityCare().freeBeds).toBe(2);

      advance(30 * 60 - 1);
      expect(services.hospitals.dischargeDue()).toEqual([]);
      expect(cityCare().freeBeds).toBe(2);

      advance(1);
      expect(services.hospitals.dischargeDue()).toHaveLength(1);
      expect(cityCare().freeBeds).toBe(3);
      expect(services.hospitals.dischargeDue()).toEqual([]); // never twice
      expect(cityCare().freeBeds).toBe(3);
      expect(repos.events.findByIncident(id).map((e) => e.eventType)).toContain('PATIENT_DISCHARGED');
    });

    it('does not book a stay for an incident that never used a bed', async () => {
      const id = await report(6, 'Fire');
      expect(services.hospitals.scheduleDischarge(id)).toBe(false);
    });
  });

  describe('returning to base', () => {
    it('drives a freed unit home and stops there', async () => {
      await completeJobAtF();
      expect(amb1()).toMatchObject({ status: 'Available', currentNode: 6 });
      expect(services.simulator.trips.get(1)).toMatchObject({ returning: true });

      services.simulator.tick(13);
      expect(amb1().currentNode).toBe(1);
      expect(services.simulator.isMoving(1)).toBe(false);
    });

    it('stops returning when the unit is sent to a new job on the way', async () => {
      await completeJobAtF();
      services.simulator.tick(3); // F to E
      expect(amb1().currentNode).toBe(5);

      const next = await report(5); // AMB-1 is right there
      expect(repos.assignments.findActiveByIncident(next)[0].unitId).toBe(1);
      services.simulator.tick(5);
      expect(amb1()).toMatchObject({ status: 'Busy', currentNode: 5 });
      expect(services.simulator.isMoving(1)).toBe(false);
    });

    it('sends free units that are away from base home after a restart (NFR-5)', () => {
      repos.units.setCurrentNode(1, 6);
      services.simulator.restore();
      expect(services.simulator.trips.get(1)).toMatchObject({ returning: true });
      expect(services.simulator.isMoving(2)).toBe(false); // AMB-2 is at home
    });
  });

  describe('demo auto-accept', () => {
    it('accepts jobs nobody answered after the delay, as the system', async () => {
      const id = await report();
      advance(4);
      expect(services.assignments.autoAcceptDue(5)).toEqual([]);
      advance(1);
      const [assignmentId] = services.assignments.autoAcceptDue(5);

      expect(repos.assignments.findById(assignmentId).state).toBe('En route');
      expect(repos.incidents.findById(id)).toMatchObject({ state: 'En route', deadlineAt: null });
      expect(services.simulator.isMoving(1)).toBe(true);
      const accepted = repos.events.findByIncident(id).filter((e) => e.eventType === 'ASSIGNMENT_STATE');
      expect(accepted.at(-1).actor).toBe('System (demo auto-accept)');
      expect(services.assignments.autoAcceptDue(5)).toEqual([]);
    });
  });

  describe('manual action', () => {
    it('is open only while the incident still waits for a crew', async () => {
      const id = await report();
      for (const seconds of [180, 120, 60]) { // three escalations, nobody accepts
        advance(seconds);
        services.escalation.checkDeadlines();
      }
      expect(repos.stats.escalations().manualActionOpen).toBe(1);

      const [assignment] = repos.assignments.findActiveByIncident(id);
      const crew = { id: 99, name: 'Crew', role: 'Unit Crew', unitId: assignment.unitId };
      services.assignments.updateStatus(crew, assignment.id, { state: 'En route' });
      expect(repos.stats.escalations().manualActionOpen).toBe(0);
    });
  });
});
