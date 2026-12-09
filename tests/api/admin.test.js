const request = require('supertest');
const { buildTestApp, bearer, PASSWORD } = require('../helpers');
const { csvCell } = require('../../src/routes/adminRoutes');

describe('Admin management (FR-11, UC-9)', () => {
  let app;
  let db;
  let container;
  let admin;
  let dispatcher;

  beforeEach(async () => {
    ({ app, db, container } = buildTestApp());
    admin = await bearer(app, 'admin@demo.test');
    dispatcher = await bearer(app, 'dispatcher@demo.test');
  });

  afterEach(() => db.close());

  const send = (method, path, body, auth = admin) =>
    request(app)[method](`/api${path}`).set('Authorization', auth).send(body);
  const lastAdminEvent = () => container.repositories.events.search({ eventType: 'ADMIN_CHANGE', limit: 1 })[0];

  describe('users', () => {
    it('lists users without password hashes', async () => {
      const res = await send('get', '/users');
      expect(res.body.items).toHaveLength(11);
      expect(res.body.items[0].passwordHash).toBeUndefined();
    });

    it('creates a dispatcher who can log in, and audits it', async () => {
      const res = await send('post', '/users', { name: 'Night Shift', email: 'night@demo.test', password: 'shift2026', role: 'Dispatcher' });
      expect(res.status).toBe(201);
      expect(res.body.item).toMatchObject({ role: 'Dispatcher', unitId: null });
      await expect(bearer(app, 'night@demo.test', 'shift2026')).resolves.toMatch(/^Bearer /);
      expect(JSON.parse(lastAdminEvent().newValue)).toMatchObject({ entity: 'user', role: 'Dispatcher' });
    });

    it('requires a free unit for a crew account (SRS A5)', async () => {
      const base = { name: 'Crew X', email: 'x@demo.test', password: 'shift2026', role: 'Unit Crew' };
      expect((await send('post', '/users', base)).body.details.unitId).toContain('must be linked');
      expect((await send('post', '/users', { ...base, unitId: 1 })).body.details.unitId).toContain('already linked');
    });

    it('disables a user so they can no longer log in', async () => {
      const res = await send('delete', '/users/3');
      expect(res.body.item.enabled).toBe(false);
      await expect(bearer(app, 'citizen@demo.test')).rejects.toThrow('401');
    });

    it('resets a password without logging it', async () => {
      await send('patch', '/users/3', { password: 'newpass2026' });
      await expect(bearer(app, 'citizen@demo.test', 'newpass2026')).resolves.toBeTruthy();
      const logged = lastAdminEvent().newValue;
      expect(logged).toContain('"passwordReset":true');
      expect(logged).not.toContain('newpass2026');
    });

    it('stops an admin locking themselves out', async () => {
      expect((await send('patch', '/users/1', { enabled: false })).status).toBe(409);
      expect((await send('patch', '/users/1', { role: 'Citizen' })).status).toBe(409);
    });

    it('rejects a duplicate email on update', async () => {
      expect((await send('patch', '/users/3', { email: 'admin@demo.test' })).status).toBe(409);
    });
  });

  describe('units', () => {
    it('creates a unit at its home location', async () => {
      const res = await send('post', '/units', { name: 'AMB-9', type: 'Ambulance', homeNode: 12 });
      expect(res.status).toBe(201);
      expect(res.body.item).toMatchObject({ name: 'AMB-9', currentNode: 12, status: 'Available' });
    });

    it('rejects a duplicate name and a disabled home location', async () => {
      expect((await send('post', '/units', { name: 'amb-1', type: 'Ambulance', homeNode: 12 })).status).toBe(409);
      db.prepare('UPDATE nodes SET enabled = 0 WHERE id = 12').run();
      expect((await send('post', '/units', { name: 'AMB-9', type: 'Ambulance', homeNode: 12 })).status).toBe(400);
    });

    it('will not disable a unit on an active assignment (UC-9 A1)', async () => {
      const citizen = await bearer(app, 'citizen@demo.test');
      const report = await request(app).post('/api/incidents').set('Authorization', citizen)
        .send({ type: 'Medical', severity: 3, node: 6, description: 'Person collapsed' });
      container.services.dispatch.dispatchIncident(report.body.incident.id);

      const res = await send('delete', '/units/1');
      expect(res.status).toBe(409);
      expect(res.body.error).toContain('active assignment');
      expect((await send('delete', '/units/2')).body.item.enabled).toBe(0);
    });

    it('moves a free unit to its new home station', async () => {
      const res = await send('patch', '/units/1', { homeNode: 20 });
      expect(res.body.item).toMatchObject({ homeNode: 20, currentNode: 20 });
    });
  });

  describe('hospitals', () => {
    it('creates and updates bed capacity', async () => {
      const created = await send('post', '/hospitals', { name: 'Lakeside', node: 20, totalBeds: 12, freeBeds: 5 });
      expect(created.status).toBe(201);
      const updated = await send('patch', `/hospitals/${created.body.item.id}`, { freeBeds: 0 });
      expect(updated.body.item.freeBeds).toBe(0);
    });

    it('never allows more free beds than total beds (SDS 6.3)', async () => {
      expect((await send('post', '/hospitals', { name: 'X', node: 20, totalBeds: 2, freeBeds: 5 })).status).toBe(400);
      expect((await send('patch', '/hospitals/1', { totalBeds: 1 })).body.details.freeBeds).toContain('cannot be more');
      expect((await send('patch', '/hospitals/1', { freeBeds: -1 })).status).toBe(400);
    });
  });

  describe('map', () => {
    it('adds a node and a road that dispatch then uses', async () => {
      const node = await send('post', '/nodes', { name: 'Airport', latitude: 33.69, longitude: 73.11 });
      expect(node.status).toBe(201);
      const road = await send('post', '/roads', { fromNode: 20, toNode: node.body.item.id, travelSeconds: 7 });
      expect(road.status).toBe(201);
      const candidates = container.services.dispatch.findCandidates('Ambulance', node.body.item.id);
      expect(candidates.length).toBeGreaterThan(0);
    });

    it('rejects bad roads (UC-9 A2)', async () => {
      expect((await send('post', '/roads', { fromNode: 1, toNode: 1, travelSeconds: 5 })).status).toBe(400);
      expect((await send('post', '/roads', { fromNode: 1, toNode: 2, travelSeconds: 0 })).status).toBe(400);
      expect((await send('post', '/roads', { fromNode: 1, toNode: 2, travelSeconds: 99999 })).status).toBe(400);
      expect((await send('post', '/roads', { fromNode: 2, toNode: 1, travelSeconds: 5 })).status).toBe(409);
      expect((await send('patch', '/roads/1', { travelSeconds: -3 })).status).toBe(400);
    });

    it('disabling a road changes routing', async () => {
      await send('delete', '/roads/2'); // A-C
      const route = container.services.dispatch.graph().shortestPath(1, 6);
      expect(route.nodes[1]).toBe(2); // now starts A-B
      const roads = await send('get', '/roads', undefined);
      expect(roads.body.roads.find((r) => r.id === 2).enabled).toBe(false);
    });

    it('will not disable a location that is in use', async () => {
      const res = await send('delete', '/nodes/1'); // AMB-1 is based at A
      expect(res.status).toBe(409);
      expect(res.body.error).toContain('unit(s)');
      expect((await send('delete', '/nodes/3')).body.item.enabled).toBe(false); // C is empty
    });
  });

  describe('audit log (UC-10)', () => {
    it('filters events and exports CSV', async () => {
      await send('post', '/nodes', { name: 'Airport', latitude: 33.69, longitude: 73.11 });
      const res = await send('get', '/events?eventType=ADMIN_CHANGE');
      expect(res.body.events).toHaveLength(1);
      expect(res.body.events[0].actor).toBe('Demo Admin (Admin #1)');

      const csv = await send('get', '/events/export.csv');
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text.split('\r\n')[0]).toBe('id,timestamp,eventType,actor,incidentId,oldValue,newValue');
    });

    it('escapes CSV cells and blocks spreadsheet formulas', () => {
      expect(csvCell('a,b')).toBe('"a,b"');
      expect(csvCell('say "hi"')).toBe('"say ""hi"""');
      expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
      expect(csvCell(null)).toBe('');
    });
  });

  it('keeps every admin endpoint away from non-admins', async () => {
    for (const [method, path] of [['get', '/users'], ['post', '/units'], ['patch', '/hospitals/1'], ['delete', '/roads/1'], ['get', '/events']]) {
      expect((await send(method, path, {}, dispatcher)).status).toBe(403);
    }
    expect(PASSWORD).toBeTruthy();
  });
});
