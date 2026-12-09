const request = require('supertest');
const { buildTestApp, bearer } = require('../helpers');

const medical = { type: 'Medical', severity: 3, node: 6, description: 'Person collapsed on the street' };

describe('Queue and dispatch API', () => {
  let app;
  let db;
  let clock;

  afterEach(() => db.close());

  describe('with automatic dispatch', () => {
    beforeEach(() => {
      ({ app, db } = buildTestApp({ autoDispatch: true }));
    });

    it('assigns a unit as soon as an incident is reported', async () => {
      const citizen = await bearer(app, 'citizen@demo.test');
      const res = await request(app).post('/api/incidents').set('Authorization', citizen).send(medical);
      expect(res.status).toBe(201);
      expect(res.body.incident.state).toBe('Assigned');
      expect(res.body.incident.assignments).toEqual([
        expect.objectContaining({ unitName: 'AMB-1', state: 'Assigned', etaSeconds: 13 }),
      ]);
      expect(res.body.incident.requirements).toEqual([{ requiredType: 'Ambulance', pending: false }]);
    });
  });

  describe('without automatic dispatch', () => {
    let citizen;
    let dispatcher;

    beforeEach(async () => {
      clock = Date.parse('2026-12-01T10:00:00Z');
      ({ app, db } = buildTestApp({ now: () => clock }));
      citizen = await bearer(app, 'citizen@demo.test');
      dispatcher = await bearer(app, 'dispatcher@demo.test');
    });

    const submit = (body) => request(app).post('/api/incidents').set('Authorization', citizen).send(body);

    it('GET /api/queue lists open incidents by priority (FR-3)', async () => {
      await submit({ ...medical, severity: 2 });
      clock += 60_000;
      await submit({ ...medical, type: 'Fire', severity: 5 });
      clock += 30_000;

      const res = await request(app).get('/api/queue').set('Authorization', dispatcher);
      expect(res.status).toBe(200);
      expect(res.body.queue).toEqual([
        expect.objectContaining({ position: 1, id: 2, severity: 5, waitingSeconds: 30, priorityScore: 5.1,
          pendingTypes: ['Fire Truck', 'Ambulance'], nodeName: 'F · F-8 Markaz' }),
        expect.objectContaining({ position: 2, id: 1, severity: 2, waitingSeconds: 90, priorityScore: 2.3,
          pendingTypes: ['Ambulance'] }),
      ]);
    });

    it('GET /api/queue is for staff only', async () => {
      expect((await request(app).get('/api/queue').set('Authorization', citizen)).status).toBe(403);
    });

    it('POST /api/incidents/:id/dispatch lets a dispatcher retry', async () => {
      await submit(medical);
      const res = await request(app).post('/api/incidents/1/dispatch').set('Authorization', dispatcher);
      expect(res.status).toBe(200);
      expect(res.body.assigned[0]).toMatchObject({ unitName: 'AMB-1' });
      expect(res.body.incident.state).toBe('Assigned');

      const events = await request(app).get('/api/incidents/1/events').set('Authorization', dispatcher);
      expect(events.body.events.find((e) => e.eventType === 'UNIT_ASSIGNED').actor)
        .toBe('Demo Dispatcher (Dispatcher #2)');
    });

    it('reports types that could not be filled', async () => {
      db.prepare("UPDATE units SET enabled = 0 WHERE type = 'Ambulance'").run();
      await submit(medical);
      const res = await request(app).post('/api/incidents/1/dispatch').set('Authorization', dispatcher);
      expect(res.body).toMatchObject({ assigned: [], unavailable: ['Ambulance'] });
      expect(res.body.incident.state).toBe('Reported');
    });

    it('only dispatchers can trigger dispatch', async () => {
      await submit(medical);
      expect((await request(app).post('/api/incidents/1/dispatch').set('Authorization', citizen)).status).toBe(403);
    });
  });
});

describe('Units and hospitals API', () => {
  it('lists units with positions and hospitals for staff only', async () => {
    const { app, db } = buildTestApp();
    const dispatcher = await bearer(app, 'dispatcher@demo.test');
    const units = await request(app).get('/api/units').set('Authorization', dispatcher);
    expect(units.body.units).toHaveLength(8);
    expect(units.body.units.find((u) => u.name === 'AMB-1')).toMatchObject({ nodeName: 'A · G-11 Markaz', status: 'Available', enabled: true });
    const hospitals = await request(app).get('/api/hospitals').set('Authorization', dispatcher);
    expect(hospitals.body.hospitals.map((h) => h.freeBeds)).toEqual([3, 8]);
    const citizen = await bearer(app, 'citizen@demo.test');
    expect((await request(app).get('/api/units').set('Authorization', citizen)).status).toBe(403);
    db.close();
  });
});
