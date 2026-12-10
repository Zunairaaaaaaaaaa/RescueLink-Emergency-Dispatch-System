const request = require('supertest');
const { buildTestApp, bearer } = require('../helpers');

// From node F (6): AMB-1 13s away, FIRE-1 9s away.
// Hospitals from F: Demo City Care at D 6s (3 free beds), Demo General 14s (8 free).
describe('Crew flow, hospitals and resolution (UC-5, FR-6)', () => {
  let app;
  let db;
  let container;
  let services;
  let repos;
  let citizen;
  let dispatcher;
  let amb1;
  let fire1;
  let alerts;

  beforeEach(async () => {
    ({ app, db, container } = buildTestApp());
    ({ services, repositories: repos } = container);
    citizen = await bearer(app, 'citizen@demo.test');
    dispatcher = await bearer(app, 'dispatcher@demo.test');
    amb1 = await bearer(app, 'amb-1@demo.test');
    fire1 = await bearer(app, 'fire-1@demo.test');
    alerts = [];
    container.bus.on('dispatcher.alert', (a) => alerts.push(a));
  });

  afterEach(() => db.close());

  async function report(body = {}) {
    const res = await request(app).post('/api/incidents').set('Authorization', citizen)
      .send({ type: 'Medical', severity: 3, node: 6, description: 'Person collapsed', ...body });
    services.dispatch.dispatchIncident(res.body.incident.id);
    return res.body.incident.id;
  }

  const mine = (auth) => request(app).get('/api/assignments/mine').set('Authorization', auth);
  const setStatus = (auth, id, state) =>
    request(app).patch(`/api/assignments/${id}/status`).set('Authorization', auth).send({ state });
  const incidentState = (id) => repos.incidents.findById(id).state;

  it('runs a medical incident from assignment to resolution', async () => {
    const incidentId = await report();

    let res = await mine(amb1);
    expect(res.body.incident).toMatchObject({ id: incidentId, type: 'Medical', nodeName: 'F · F-8 Markaz' });
    expect(res.body.assignment).toMatchObject({ state: 'Assigned', arrived: false });
    const assignmentId = res.body.assignment.id;

    res = await setStatus(amb1, assignmentId, 'En route');
    expect(res.status).toBe(200);
    expect(res.body.assignment.acceptedAt).toBeTruthy();
    expect(incidentState(incidentId)).toBe('En route');
    expect(services.simulator.isMoving(1)).toBe(true);

    res = await setStatus(amb1, assignmentId, 'On scene');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('not reached');

    services.simulator.tick(13);
    expect((await mine(amb1)).body.assignment.arrived).toBe(true);

    res = await setStatus(amb1, assignmentId, 'On scene');
    expect(res.status).toBe(200);
    expect(incidentState(incidentId)).toBe('On scene');
    expect(res.body.incident.hospitalName).toBe('Demo City Care');
    expect(repos.hospitals.findById(2).freeBeds).toBe(2);

    res = await setStatus(amb1, assignmentId, 'Resolved');
    expect(res.status).toBe(200);
    expect(res.body.assignment).toBeNull();
    expect(incidentState(incidentId)).toBe('Resolved');
    expect(repos.units.findById(1)).toMatchObject({ status: 'Available', currentNode: 6 });

    const types = repos.events.findByIncident(incidentId).map((e) => e.eventType);
    expect(types).toEqual([
      'INCIDENT_CREATED', 'UNIT_ASSIGNED', 'STATE_CHANGED',
      'ASSIGNMENT_STATE', 'STATE_CHANGED',
      'ASSIGNMENT_STATE', 'STATE_CHANGED', 'HOSPITAL_SELECTED',
      'ASSIGNMENT_STATE', 'STATE_CHANGED',
    ]);
  });

  it('rejects illegal jumps and other units\' assignments', async () => {
    await report();
    const { id } = (await mine(amb1)).body.assignment;
    expect((await setStatus(amb1, id, 'Resolved')).status).toBe(409);
    expect((await setStatus(amb1, id, 'Flying')).status).toBe(400);
    expect((await setStatus(fire1, id, 'En route')).status).toBe(404);
    expect((await setStatus(citizen, id, 'En route')).status).toBe(403);
  });

  it('shows no assignment when the unit is free', async () => {
    const res = await mine(fire1);
    expect(res.body).toMatchObject({ assignment: null, unit: { name: 'FIRE-1' } });
  });

  it('keeps a multi-unit incident On scene until every unit is done', async () => {
    const incidentId = await report({ type: 'Fire', severity: 4 }); // Fire Truck + Ambulance
    const fireAssignment = (await mine(fire1)).body.assignment.id;
    const ambAssignment = (await mine(amb1)).body.assignment.id;

    await setStatus(fire1, fireAssignment, 'En route');
    services.simulator.tick(9);
    await setStatus(fire1, fireAssignment, 'On scene');
    await setStatus(fire1, fireAssignment, 'Resolved');
    expect(incidentState(incidentId)).toBe('On scene');

    await setStatus(amb1, ambAssignment, 'En route');
    services.simulator.tick(13);
    await setStatus(amb1, ambAssignment, 'On scene');
    await setStatus(amb1, ambAssignment, 'Resolved');
    expect(incidentState(incidentId)).toBe('Resolved');
  });

  it('lets a dispatcher resolve an On scene incident and cancels units still travelling', async () => {
    const incidentId = await report({ type: 'Fire', severity: 4 });
    const fireAssignment = (await mine(fire1)).body.assignment.id;
    const ambAssignment = (await mine(amb1)).body.assignment.id;
    await setStatus(fire1, fireAssignment, 'En route');
    await setStatus(amb1, ambAssignment, 'En route');
    services.simulator.tick(9);
    await setStatus(fire1, fireAssignment, 'On scene');

    const resolve = (auth) => request(app).patch(`/api/incidents/${incidentId}/resolve`).set('Authorization', auth);
    expect((await resolve(citizen)).status).toBe(403);
    const res = await resolve(dispatcher);
    expect(res.status).toBe(200);
    expect(res.body.incident.state).toBe('Resolved');
    expect(res.body.incident.assignments.map((a) => [a.unitName, a.state]))
      .toEqual([['FIRE-1', 'Resolved'], ['AMB-1', 'Cancelled']]);
    // AMB-1 no longer heads for the incident: it turns round and drives back to base
    expect(services.simulator.trips.get(1)).toMatchObject({ returning: true, incidentId: null });
    expect(services.simulator.trips.get(1).path.at(-1)).toBe(repos.units.findById(1).homeNode);
    expect(repos.units.findById(1).status).toBe('Available');
  });

  it('refuses to resolve an incident that is not On scene', async () => {
    const incidentId = await report();
    const res = await request(app).patch(`/api/incidents/${incidentId}/resolve`).set('Authorization', dispatcher);
    expect(res.status).toBe(409);
  });

  it('alerts the dispatcher when no hospital has a bed (UC-5 A2)', async () => {
    db.prepare('UPDATE hospitals SET freeBeds = 0').run();
    const incidentId = await report();
    const { id } = (await mine(amb1)).body.assignment;
    await setStatus(amb1, id, 'En route');
    services.simulator.tick(13);
    const res = await setStatus(amb1, id, 'On scene');
    expect(res.status).toBe(200);
    expect(res.body.incident.hospitalName).toBeNull();
    expect(repos.events.findByIncident(incidentId).map((e) => e.eventType)).toContain('NO_HOSPITAL_CAPACITY');
    expect(alerts).toEqual([expect.objectContaining({ incidentId, level: 'critical' })]);
  });

  it('returns the bed when an incident with a hospital is cancelled', async () => {
    const incidentId = await report();
    const { id } = (await mine(amb1)).body.assignment;
    await setStatus(amb1, id, 'En route');
    services.simulator.tick(13);
    await setStatus(amb1, id, 'On scene');
    expect(repos.hospitals.findById(2).freeBeds).toBe(2);

    await request(app).patch(`/api/incidents/${incidentId}/cancel`).set('Authorization', dispatcher).send({});
    expect(repos.hospitals.findById(2).freeBeds).toBe(3);
  });

  it('never over-books the last bed (SDS 13.3)', () => {
    db.prepare('UPDATE hospitals SET freeBeds = 0 WHERE id = 1').run();
    db.prepare('UPDATE hospitals SET freeBeds = 1 WHERE id = 2').run();
    const make = () => repos.incidents.create({
      type: 'Medical', severity: 3, node: 6, description: 'x', reporterId: 3, createdAt: new Date().toISOString(),
    });
    const results = [make(), make()].map((id) => services.hospitals.reserveBed(id, 'System'));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(repos.hospitals.findById(2).freeBeds).toBe(0);
  });
});

describe('automatic dispatch when a unit is freed', () => {
  it('gives the freed unit to an incident that was waiting', async () => {
    const { app, db, container } = buildTestApp({ autoDispatch: true });
    db.prepare("UPDATE units SET enabled = 0 WHERE name IN ('AMB-2','AMB-3')").run();
    const citizen = await bearer(app, 'citizen@demo.test');
    const dispatcher = await bearer(app, 'dispatcher@demo.test');
    const send = () => request(app).post('/api/incidents').set('Authorization', citizen)
      .send({ type: 'Medical', severity: 3, node: 6, description: 'Person collapsed' });

    const first = (await send()).body.incident;
    const second = (await send()).body.incident;
    expect(first.state).toBe('Assigned');
    expect(second.state).toBe('Reported');

    await request(app).patch(`/api/incidents/${first.id}/cancel`).set('Authorization', dispatcher).send({});
    expect(container.repositories.incidents.findById(second.id).state).toBe('Assigned');
    db.close();
  });
});
