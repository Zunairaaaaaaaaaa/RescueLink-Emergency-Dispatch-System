const { openDatabase } = require('../../src/db/database');
const { seed } = require('../../src/db/seed');
const { createContainer } = require('../../src/container');
const { limitSeconds, escalatedSeverity, deadlineFrom } = require('../../src/models/escalationPolicy');
const { PASSWORD, testConfig } = require('../helpers');

const CITIZEN = { id: 3, name: 'Demo Citizen', role: 'Citizen' };

describe('escalationPolicy (Appendix B)', () => {
  it.each([[5, 60], [4, 120], [3, 180], [2, 300], [1, 600]])('severity %i waits %i s', (severity, seconds) => {
    expect(limitSeconds(severity)).toBe(seconds);
  });

  it('scales limits for demos and never goes below one second', () => {
    expect(limitSeconds(3, 0.1)).toBe(18);
    expect(limitSeconds(5, 0.001)).toBe(1);
    expect(() => limitSeconds(9)).toThrow();
  });

  it('raises severity by one up to 5', () => {
    expect([1, 2, 3, 4, 5].map(escalatedSeverity)).toEqual([2, 3, 4, 5, 5]);
    expect(deadlineFrom(0, 5)).toBe('1970-01-01T00:01:00.000Z');
  });
});

describe('EscalationService (FR-9, UC-8)', () => {
  let db;
  let container;
  let repos;
  let services;
  let clock;
  let bus;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seed(db, PASSWORD);
    clock = Date.parse('2026-12-01T10:00:00Z');
    container = createContainer({ db, config: testConfig, now: () => clock, autoDispatch: false });
    ({ repositories: repos, services } = container);
    bus = [];
    ['incident.escalated', 'dispatcher.alert'].forEach((name) => container.bus.on(name, (p) => bus.push([name, p])));
  });

  afterEach(() => db.close());

  const report = (body = {}) => services.incidents.createIncident(CITIZEN,
    { type: 'Medical', severity: 3, node: 6, description: 'Person collapsed', ...body });
  const advance = (seconds) => { clock += seconds * 1000; };
  const incident = (id) => repos.incidents.findById(id);

  it('starts the timer when the incident is reported', async () => {
    const { id } = await report({ severity: 4 });
    expect(incident(id).deadlineAt).toBe('2026-12-01T10:02:00.000Z');
  });

  it('does nothing before the deadline', async () => {
    await report();
    advance(179);
    expect(services.escalation.checkDeadlines()).toEqual([]);
  });

  it('escalates an unassigned incident and retries dispatch', async () => {
    db.prepare("UPDATE units SET enabled = 0 WHERE type = 'Ambulance'").run();
    const { id } = await report();
    db.prepare("UPDATE units SET enabled = 1 WHERE name = 'AMB-2'").run();
    advance(180);

    const [result] = services.escalation.checkDeadlines();
    expect(result).toMatchObject({ incidentId: id, severity: 4, escalationCount: 1, manualActionRequired: false });
    expect(incident(id)).toMatchObject({ severity: 4, initialSeverity: 3, escalationCount: 1, state: 'Assigned' });
    expect(repos.assignments.findByIncident(id)[0].unitName).toBe('AMB-2');
    expect(bus.map(([n]) => n)).toEqual(['incident.escalated', 'dispatcher.alert']);
  });

  it('restarts the timer from assignment using the current severity', async () => {
    const { id } = await report({ severity: 2 });
    advance(30);
    services.dispatch.dispatchIncident(id);
    expect(incident(id).deadlineAt).toBe('2026-12-01T10:05:30.000Z'); // 30 s + 300 s
  });

  it('reassigns an unaccepted unit to the next nearest one (UC-8 step 4)', async () => {
    const { id } = await report();
    services.dispatch.dispatchIncident(id); // AMB-1
    advance(180);

    const [result] = services.escalation.checkDeadlines();
    expect(result.reassigned).toEqual([expect.objectContaining({ from: 1, to: expect.objectContaining({ unitName: 'AMB-3' }) })]);
    const assignments = repos.assignments.findByIncident(id);
    expect(assignments.map((a) => [a.unitName, a.state])).toEqual([['AMB-1', 'Cancelled'], ['AMB-3', 'Assigned']]);
    expect(repos.units.findById(1).status).toBe('Available');
    expect(incident(id).state).toBe('Assigned');
  });

  it('keeps the current unit when no other is free', async () => {
    db.prepare("UPDATE units SET enabled = 0 WHERE name IN ('AMB-2','AMB-3')").run();
    const { id } = await report();
    services.dispatch.dispatchIncident(id);
    advance(180);
    const [result] = services.escalation.checkDeadlines();
    expect(result.reassigned).toEqual([]);
    expect(repos.assignments.findActiveByIncident(id).map((a) => a.unitId)).toEqual([1]);
  });

  it('uses shorter limits as severity rises and stops after three escalations', async () => {
    db.prepare("UPDATE units SET enabled = 0 WHERE type = 'Ambulance'").run();
    const { id } = await report(); // severity 3: 180 s
    advance(180);
    services.escalation.checkDeadlines(); // -> 4, next in 120 s
    advance(119);
    expect(services.escalation.checkDeadlines()).toEqual([]);
    advance(1);
    services.escalation.checkDeadlines(); // -> 5, next in 60 s
    advance(60);
    const [third] = services.escalation.checkDeadlines();

    expect(third).toMatchObject({ severity: 5, escalationCount: 3, manualActionRequired: true });
    expect(incident(id).deadlineAt).toBeNull();
    advance(3600);
    expect(services.escalation.checkDeadlines()).toEqual([]);

    const types = repos.events.findByIncident(id).map((e) => e.eventType);
    expect(types.filter((t) => t === 'ESCALATED')).toHaveLength(3);
    expect(types).toContain('MANUAL_ACTION_REQUIRED');
    expect(bus.at(-1)[1]).toMatchObject({ level: 'critical', message: expect.stringContaining('manual action required') });
  });

  it('keeps the timer stopped after three escalations even when units are swapped', async () => {
    const { id } = await report(); // severity 3
    services.dispatch.dispatchIncident(id); // AMB-1
    for (const seconds of [180, 120, 60]) { // each escalation reassigns to another free ambulance
      advance(seconds);
      services.escalation.checkDeadlines();
    }

    expect(incident(id)).toMatchObject({ escalationCount: 3, deadlineAt: null });
    advance(3600);
    expect(services.escalation.checkDeadlines()).toEqual([]);
    expect(incident(id).escalationCount).toBe(3);
    expect(repos.assignments.findActiveByIncident(id)).toHaveLength(1);
  });

  it('stops the timer once the crew accepts', async () => {
    const { id } = await report();
    services.dispatch.dispatchIncident(id);
    const crew = { id: 4, name: 'AMB-1 Crew', role: 'Unit Crew', unitId: 1 };
    services.assignments.updateStatus(crew, repos.assignments.findByIncident(id)[0].id, { state: 'En route' });
    expect(incident(id).deadlineAt).toBeNull();
    advance(3600);
    expect(services.escalation.checkDeadlines()).toEqual([]);
  });

  it('skips incidents that are no longer waiting', async () => {
    const { id } = await report();
    db.prepare("UPDATE incidents SET state = 'Cancelled' WHERE id = ?").run(id);
    advance(600);
    expect(services.escalation.escalate(id)).toBeNull();
    expect(services.escalation.escalate(999)).toBeNull();
  });
});
