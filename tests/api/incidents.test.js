const request = require('supertest');
const { buildTestApp, bearer } = require('../helpers');

const report = { type: 'Road Accident', severity: 4, node: 6, description: 'Two cars collided at the junction' };

describe('Incidents API', () => {
  let app;
  let db;
  let container;
  let clock;
  let citizen;
  let dispatcher;
  let admin;

  beforeEach(async () => {
    clock = Date.parse('2026-12-01T10:00:00Z');
    ({ app, db, container } = buildTestApp({ now: () => clock }));
    citizen = await bearer(app, 'citizen@demo.test');
    dispatcher = await bearer(app, 'dispatcher@demo.test');
    admin = await bearer(app, 'admin@demo.test');
  });

  afterEach(() => db.close());

  const submit = (body = report, auth = citizen) =>
    request(app).post('/api/incidents').set('Authorization', auth).send(body);

  describe('POST /api/incidents (UC-2)', () => {
    it('stores a Reported incident with its Appendix C requirements', async () => {
      const res = await submit();
      expect(res.status).toBe(201);
      expect(res.body.incident).toMatchObject({
        id: 1, state: 'Reported', type: 'Road Accident', severity: 4, initialSeverity: 4,
        node: 6, nodeName: 'F · F-8 Markaz', escalationCount: 0, createdAt: '2026-12-01T10:00:00.000Z',
        requirements: [
          { requiredType: 'Ambulance', pending: true },
          { requiredType: 'Police Vehicle', pending: true },
        ],
        assignments: [],
      });
    });

    it('records a creation event', async () => {
      await submit();
      const events = container.repositories.events.findByIncident(1);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ eventType: 'INCIDENT_CREATED', actor: 'Demo Citizen (Citizen #3)' });
      expect(JSON.parse(events[0].newValue)).toMatchObject({ state: 'Reported', severity: 4 });
    });

    it('returns field-specific errors (UC-2 A1)', async () => {
      const res = await submit({ type: 'Flood', severity: 7, node: 999, description: 'x' });
      expect(res.status).toBe(400);
      expect(Object.keys(res.body.details).sort()).toEqual(['description', 'node', 'severity', 'type']);
      expect(res.body.details.node).toBe('Location does not exist on the city map');
    });

    it('rejects a disabled location', async () => {
      db.prepare('UPDATE nodes SET enabled = 0 WHERE id = 6').run();
      expect((await submit()).status).toBe(400);
    });

    it('rate-limits a citizen to 5 reports per 10 minutes (UC-2 A2)', async () => {
      for (let i = 0; i < 5; i += 1) expect((await submit()).status).toBe(201);
      const limited = await submit();
      expect(limited.status).toBe(429);
      expect(limited.body.error).toContain('at most 5 every 10 minutes');

      clock += 10 * 60_000 + 1;
      expect((await submit()).status).toBe(201);
    });

    it('only Citizens can report', async () => {
      expect((await submit(report, dispatcher)).status).toBe(403);
      expect((await request(app).post('/api/incidents').send(report)).status).toBe(401);
    });

    it('stores HTML as plain text', async () => {
      const res = await submit({ ...report, description: '<script>alert(1)</script>' });
      expect(res.body.incident.description).toBe('<script>alert(1)</script>');
    });
  });

  describe('viewing incidents (UC-3)', () => {
    it('GET /mine lists only my reports, newest first', async () => {
      await submit();
      clock += 1000;
      await submit({ ...report, type: 'Medical' });
      await request(app).post('/api/auth/signup').send({ name: 'Other', email: 'o@x.test', password: 'rescue2026' });
      const other = await bearer(app, 'o@x.test', 'rescue2026');
      await submit(report, other);

      const res = await request(app).get('/api/incidents/mine').set('Authorization', citizen);
      expect(res.body.incidents.map((i) => i.id)).toEqual([2, 1]);
    });

    it('hides other citizens\' incidents behind a 404', async () => {
      await submit();
      await request(app).post('/api/auth/signup').send({ name: 'Other', email: 'o@x.test', password: 'rescue2026' });
      const other = await bearer(app, 'o@x.test', 'rescue2026');
      expect((await request(app).get('/api/incidents/1').set('Authorization', other)).status).toBe(404);
      expect((await request(app).get('/api/incidents/1').set('Authorization', citizen)).status).toBe(200);
    });

    it('lets staff list and filter all incidents', async () => {
      await submit();
      const all = await request(app).get('/api/incidents').set('Authorization', dispatcher);
      expect(all.body.incidents).toHaveLength(1);
      const none = await request(app).get('/api/incidents?state=Resolved').set('Authorization', admin);
      expect(none.body.incidents).toEqual([]);
      const bad = await request(app).get('/api/incidents?state=Nope').set('Authorization', admin);
      expect(bad.status).toBe(400);
      expect((await request(app).get('/api/incidents').set('Authorization', citizen)).status).toBe(403);
    });

    it('lets a crew see only incidents their unit is assigned to', async () => {
      await submit({ ...report, type: 'Medical' });
      await submit({ ...report, type: 'Medical' });
      container.services.dispatch.dispatchIncident(1);
      const crew = await bearer(app, 'amb-1@demo.test');
      expect((await request(app).get('/api/incidents/1').set('Authorization', crew)).status).toBe(200);
      expect((await request(app).get('/api/incidents/2').set('Authorization', crew)).status).toBe(404);
    });

    it('returns event history to staff only', async () => {
      await submit();
      const res = await request(app).get('/api/incidents/1/events').set('Authorization', dispatcher);
      expect(res.body.events.map((e) => e.eventType)).toEqual(['INCIDENT_CREATED']);
      expect((await request(app).get('/api/incidents/1/events').set('Authorization', citizen)).status).toBe(403);
    });

    it('rejects a non-numeric id', async () => {
      expect((await request(app).get('/api/incidents/abc').set('Authorization', dispatcher)).status).toBe(400);
    });
  });

  describe('PATCH /api/incidents/:id/cancel', () => {
    const cancel = (id, auth, body = {}) =>
      request(app).patch(`/api/incidents/${id}/cancel`).set('Authorization', auth).send(body);

    it('lets a citizen cancel their own Reported incident and logs it', async () => {
      await submit();
      const res = await cancel(1, citizen, { reason: 'False alarm' });
      expect(res.status).toBe(200);
      expect(res.body.incident.state).toBe('Cancelled');
      const last = container.repositories.events.findByIncident(1).at(-1);
      expect(last.eventType).toBe('STATE_CHANGED');
      expect(JSON.parse(last.oldValue)).toEqual({ state: 'Reported' });
      expect(JSON.parse(last.newValue)).toEqual({ state: 'Cancelled', reason: 'False alarm' });
    });

    it('stops a citizen cancelling once a unit is assigned', async () => {
      await submit({ ...report, type: 'Medical' });
      container.services.dispatch.dispatchIncident(1);
      const res = await cancel(1, citizen);
      expect(res.status).toBe(409);
      expect(res.body.error).toContain('contact the dispatcher');
    });

    it('lets a dispatcher cancel an assigned incident and frees the unit', async () => {
      await submit({ ...report, type: 'Medical' });
      const [{ unitId }] = container.services.dispatch.dispatchIncident(1).assigned;
      const res = await cancel(1, dispatcher);
      expect(res.status).toBe(200);
      expect(res.body.incident.assignments[0].state).toBe('Cancelled');
      expect(container.repositories.units.findById(unitId).status).toBe('Available');
      const types = container.repositories.events.findByIncident(1).map((e) => e.eventType);
      expect(types).toEqual(['INCIDENT_CREATED', 'UNIT_ASSIGNED', 'STATE_CHANGED', 'ASSIGNMENT_CANCELLED', 'STATE_CHANGED']);
    });

    it('rejects cancelling a final incident and keeps its state', async () => {
      await submit();
      await cancel(1, dispatcher);
      const res = await cancel(1, dispatcher);
      expect(res.status).toBe(409);
      expect(container.repositories.incidents.findById(1).state).toBe('Cancelled');
    });

    it('does not let Admins or crews cancel', async () => {
      await submit();
      expect((await cancel(1, admin)).status).toBe(403);
      expect((await cancel(1, await bearer(app, 'amb-1@demo.test'))).status).toBe(403);
    });
  });

  describe('changeState (FR-7)', () => {
    it('rejects an illegal jump and leaves the state unchanged', async () => {
      await submit();
      expect(() => container.services.incidents.changeState(1, 'Resolved', 'System'))
        .toThrow('Cannot change incident from "Reported" to "Resolved"');
      expect(container.repositories.incidents.findById(1).state).toBe('Reported');
      expect(container.repositories.events.findByIncident(1)).toHaveLength(1);
    });
  });

  describe('map', () => {
    it('lists enabled nodes and roads for any logged-in user', async () => {
      db.prepare('UPDATE nodes SET enabled = 0 WHERE id = 20').run();
      const nodes = await request(app).get('/api/nodes').set('Authorization', citizen);
      expect(nodes.body.nodes).toHaveLength(19);
      const adminNodes = await request(app).get('/api/nodes').set('Authorization', admin);
      expect(adminNodes.body.nodes).toHaveLength(20);
      const roads = await request(app).get('/api/roads').set('Authorization', citizen);
      // Roads touching the disabled node are left out
      expect(roads.body.roads.some((r) => r.fromNode === 20 || r.toNode === 20)).toBe(false);
    });
  });
});
