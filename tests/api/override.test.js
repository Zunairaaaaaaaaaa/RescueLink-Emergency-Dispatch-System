const request = require('supertest');
const { buildTestApp, bearer } = require('../helpers');

// UC-7: from node F, ambulances rank AMB-1 13s, AMB-3 18s, AMB-2 23s.
describe('Dispatcher override (UC-7, FR-10)', () => {
  let app;
  let db;
  let container;
  let dispatcher;
  let citizen;

  beforeEach(async () => {
    ({ app, db, container } = buildTestApp());
    dispatcher = await bearer(app, 'dispatcher@demo.test');
    citizen = await bearer(app, 'citizen@demo.test');
  });

  afterEach(() => db.close());

  async function report(body = {}) {
    const res = await request(app).post('/api/incidents').set('Authorization', citizen)
      .send({ type: 'Medical', severity: 3, node: 6, description: 'Person collapsed', ...body });
    return res.body.incident.id;
  }

  const override = (id, body, auth = dispatcher) =>
    request(app).post(`/api/incidents/${id}/override`).set('Authorization', auth).send(body);

  it('lists free units ranked by ETA', async () => {
    const id = await report();
    const res = await request(app).get(`/api/incidents/${id}/candidates?type=Ambulance`).set('Authorization', dispatcher);
    expect(res.body.candidates.map((c) => [c.name, c.etaSeconds])).toEqual([['AMB-1', 13], ['AMB-3', 18], ['AMB-2', 23]]);
    const bad = await request(app).get(`/api/incidents/${id}/candidates?type=Boat`).set('Authorization', dispatcher);
    expect(bad.status).toBe(400);
  });

  it('assigns a pending type by hand', async () => {
    const id = await report();
    const res = await override(id, { unitId: 3, reason: 'Closer to patient in practice' });
    expect(res.status).toBe(201);
    expect(res.body.assignment).toMatchObject({ unitName: 'AMB-3', etaSeconds: 18 });
    expect(res.body.incident.state).toBe('Assigned');
  });

  it('replaces an assigned unit, frees the old one and logs the reason', async () => {
    const id = await report();
    container.services.dispatch.dispatchIncident(id); // AMB-1
    const res = await override(id, { assignmentId: 1, unitId: 2, reason: 'AMB-1 reported a flat tyre' });
    expect(res.status).toBe(201);
    expect(res.body.incident.assignments.map((a) => [a.unitName, a.state]))
      .toEqual([['AMB-1', 'Cancelled'], ['AMB-2', 'Assigned']]);
    expect(container.repositories.units.findById(1).status).toBe('Available');

    const events = container.repositories.events.findByIncident(id);
    const log = events.find((e) => e.eventType === 'OVERRIDE');
    expect(log.actor).toBe('Demo Dispatcher (Dispatcher #2)');
    expect(JSON.parse(log.newValue)).toMatchObject({ unitName: 'AMB-2', reason: 'AMB-1 reported a flat tyre' });
    expect(JSON.parse(log.oldValue)).toMatchObject({ unitId: 1, state: 'Assigned' });
  });

  it('replaces a unit that is already en route and stops its movement', async () => {
    const id = await report();
    container.services.dispatch.dispatchIncident(id);
    const crew = await bearer(app, 'amb-1@demo.test');
    await request(app).patch('/api/assignments/1/status').set('Authorization', crew).send({ state: 'En route' });
    expect(container.services.simulator.isMoving(1)).toBe(true);

    const res = await override(id, { assignmentId: 1, unitId: 3, reason: 'Road blocked on AMB-1 route' });
    expect(res.status).toBe(201);
    expect(container.services.simulator.isMoving(1)).toBe(false);
    expect(res.body.incident.state).toBe('En route');
  });

  it.each([
    [{ unitId: 1 }, 400, 'reason'],
    [{ unitId: 1, reason: 'ok' }, 400, 'reason'],
    [{ unitId: 99, reason: 'Valid reason' }, 400, 'does not exist'],
    [{ unitId: 4, reason: 'Valid reason' }, 409, 'no unassigned Fire Truck'],
  ])('rejects %p', async (body, status, message) => {
    const id = await report();
    const res = await override(id, body);
    expect(res.status).toBe(status);
    expect(JSON.stringify(res.body)).toContain(message);
  });

  it('rejects a busy unit, a wrong type and a missing assignment', async () => {
    const first = await report();
    const second = await report();
    container.services.dispatch.dispatchIncident(first); // AMB-1 busy

    expect((await override(second, { unitId: 1, reason: 'Valid reason' })).status).toBe(409);
    expect((await override(first, { assignmentId: 1, unitId: 4, reason: 'Valid reason' })).body.error)
      .toContain('A Ambulance is needed');
    expect((await override(second, { assignmentId: 1, unitId: 2, reason: 'Valid reason' })).status).toBe(404);
  });

  it('rejects overrides once the incident is on scene or closed', async () => {
    const id = await report();
    db.prepare("UPDATE incidents SET state = 'On scene' WHERE id = ?").run(id);
    expect((await override(id, { unitId: 2, reason: 'Valid reason' })).status).toBe(409);
  });

  it('is for dispatchers only', async () => {
    const id = await report();
    expect((await override(id, { unitId: 2, reason: 'Valid reason' }, citizen)).status).toBe(403);
  });
});
