const http = require('http');
const request = require('supertest');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');
const { attachRealtime } = require('../../src/realtime/socketServer');
const { normalisePhone, hashCode } = require('../../src/services/IncidentService');
const { buildTestApp, bearer } = require('../helpers');

const report = {
  type: 'Medical', severity: 4, node: 6, description: 'Elderly man collapsed outside the market',
  name: 'Ali Raza', phone: '0300 1234567',
};

describe('normalisePhone', () => {
  it.each([
    ['0300 1234567', '03001234567'],
    ['+92-300-1234567', '+923001234567'],
    ['(051) 926 1122', '0519261122'],
  ])('accepts %p', (raw, expected) => expect(normalisePhone(raw)).toBe(expected));

  it.each(['12345', 'call me', '+92 300 abc 4567', '1234567890123456', undefined])('rejects %p', (raw) => {
    expect(normalisePhone(raw)).toBeNull();
  });
});

describe('Guest emergency reports (no login)', () => {
  let app;
  let db;
  let container;

  beforeEach(() => {
    ({ app, db, container } = buildTestApp({ autoDispatch: true }));
  });

  afterEach(() => db.close());

  const submit = (body = report, ip) => {
    const req = request(app).post('/api/public/incidents');
    if (ip) req.set('X-Forwarded-For', ip);
    return req.send(body);
  };

  it('accepts a report without signing in and dispatches it', async () => {
    const res = await submit();
    expect(res.status).toBe(201);
    expect(res.body.trackingCode).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(res.body.incident).toMatchObject({
      state: 'Assigned', type: 'Medical', guestName: 'Ali Raza', canCancel: false,
      assignments: [expect.objectContaining({ unitName: 'AMB-1' })],
    });
  });

  it('stores only a hash of the tracking code, never the code', async () => {
    const { body } = await submit();
    const row = container.repositories.incidents.findById(body.incident.id);
    expect(row.trackingCodeHash).toBe(hashCode(body.trackingCode));
    expect(JSON.stringify(row)).not.toContain(body.trackingCode);
    expect(row).toMatchObject({ reporterId: null, guestPhone: '03001234567' });
  });

  it('logs the guest as the actor', async () => {
    const { body } = await submit();
    const [created] = container.repositories.events.findByIncident(body.incident.id);
    expect(created.actor).toBe('Guest Ali Raza (03001234567)');
    expect(JSON.parse(created.newValue)).toMatchObject({ guest: true });
  });

  it('requires a name and a valid callback number', async () => {
    const res = await submit({ ...report, name: '', phone: 'none' });
    expect(res.status).toBe(400);
    expect(res.body.details).toMatchObject({ name: expect.any(String), phone: expect.stringContaining('valid phone') });
  });

  it('applies the same report validation as signed-in users', async () => {
    const res = await submit({ ...report, severity: 9, node: 999 });
    expect(Object.keys(res.body.details).sort()).toEqual(['node', 'severity']);
  });

  it('limits guest reports per phone number', async () => {
    for (let i = 0; i < 3; i += 1) expect((await submit(report)).status).toBe(201);
    const res = await submit(report);
    expect(res.status).toBe(429);
    expect(res.body.error).toContain('1122');
  });

  it('limits guest reports per network address', async () => {
    const phones = ['03001111111', '03002222222', '03003333333', '03004444444'];
    const statuses = [];
    for (const phone of phones) statuses.push((await submit({ ...report, phone })).status);
    expect(statuses).toEqual([201, 201, 201, 429]);
  });

  describe('tracking link', () => {
    it('shows status, units and ETA without the audit log or secrets', async () => {
      const { body } = await submit();
      const res = await request(app).get('/api/public/track').set('X-Tracking-Code', body.trackingCode);
      expect(res.status).toBe(200);
      expect(res.body.incident).toMatchObject({ id: body.incident.id, state: 'Assigned', nodeName: 'F · F-8 Markaz' });
      expect(Object.keys(res.body.incident)).not.toEqual(expect.arrayContaining(['guestPhone', 'reporterIp', 'trackingCodeHash']));
      expect(res.body.incident.assignments[0]).toEqual({
        unitId: 1, unitName: 'AMB-1', unitType: 'Ambulance', state: 'Assigned', etaSeconds: 13, route: [1, 3, 2, 4, 5, 6],
      });
    });

    it('returns 404 for a wrong, malformed or missing code', async () => {
      expect((await request(app).get('/api/public/track')).status).toBe(404);
      await submit();
      expect((await request(app).get('/api/public/track').set('X-Tracking-Code', 'AAAAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
      expect((await request(app).get('/api/public/track').set('X-Tracking-Code', 'short')).status).toBe(404);
    });

    it('lets the guest cancel only before a unit is assigned', async () => {
      db.prepare("UPDATE units SET enabled = 0 WHERE type = 'Ambulance'").run();
      const waiting = (await submit()).body;
      expect(waiting.incident.canCancel).toBe(true);
      const cancelled = await request(app).patch('/api/public/track/cancel').set('X-Tracking-Code', waiting.trackingCode);
      expect(cancelled.body.incident.state).toBe('Cancelled');

      db.prepare("UPDATE units SET enabled = 1 WHERE type = 'Ambulance'").run();
      const assigned = (await submit({ ...report, phone: '03009999999' })).body;
      const refused = await request(app).patch('/api/public/track/cancel').set('X-Tracking-Code', assigned.trackingCode);
      expect(refused.status).toBe(409);
    });
  });

  it('lists locations publicly but keeps everything else behind sign-in', async () => {
    const nodes = await request(app).get('/api/public/nodes');
    expect(nodes.body.nodes).toHaveLength(20);
    expect(Object.keys(nodes.body.nodes[0])).toEqual(['id', 'name', 'latitude', 'longitude']);
    expect((await request(app).get('/api/incidents')).status).toBe(401);
    expect((await request(app).get('/api/units')).status).toBe(401);
  });

  it('shows dispatchers the callback number but not the secrets', async () => {
    const { body } = await submit();
    const dispatcher = await bearer(app, 'dispatcher@demo.test');
    const res = await request(app).get(`/api/incidents/${body.incident.id}`).set('Authorization', dispatcher);
    expect(res.body.incident).toMatchObject({ guestName: 'Ali Raza', guestPhone: '03001234567', isGuest: true });
    expect(res.body.incident.trackingCodeHash).toBeUndefined();
    expect(res.body.incident.reporterIp).toBeUndefined();
  });
});

describe('Live updates for a guest tracking link', () => {
  let app;
  let db;
  let container;
  let server;
  let io;
  let url;
  const sockets = [];

  beforeEach(async () => {
    ({ app, db, container } = buildTestApp({ autoDispatch: true }));
    server = http.createServer(app);
    io = attachRealtime(new Server(server), container);
    await new Promise((resolve) => server.listen(0, resolve));
    url = `http://localhost:${server.address().port}`;
  });

  afterEach(async () => {
    sockets.splice(0).forEach((s) => s.disconnect());
    io.close();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  const open = (auth) => {
    const socket = connect(url, { auth, transports: ['websocket'] });
    sockets.push(socket);
    return socket;
  };

  it('streams only the tracked report to the guest', async () => {
    const mine = (await request(app).post('/api/public/incidents').send(report)).body;
    const other = (await request(app).post('/api/public/incidents')
      .send({ ...report, phone: '03007654321', type: 'Fire', severity: 2 })).body;

    const socket = open({ trackingCode: mine.trackingCode });
    await new Promise((resolve, reject) => { socket.on('connect', resolve); socket.on('connect_error', reject); });
    const seen = [];
    socket.onAny((event, payload) => seen.push([event, payload.incidentId ?? payload.unitId]));

    const crew = await bearer(app, 'amb-1@demo.test');
    await request(app).patch(`/api/assignments/${mine.incident.assignments.length ? 1 : 0}/status`)
      .set('Authorization', crew).send({ state: 'En route' });
    const fireCrew = await bearer(app, 'fire-1@demo.test');
    await request(app).patch('/api/assignments/2/status').set('Authorization', fireCrew).send({ state: 'En route' });
    container.services.simulator.tick(1);
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some(([event, id]) => event === 'incident:state' && id === mine.incident.id)).toBe(true);
    expect(seen.some(([, id]) => id === other.incident.id)).toBe(false);
  });

  it('refuses a socket with a wrong tracking code', async () => {
    const socket = open({ trackingCode: 'AAAAAAAAAAAAAAAAAAAAAAAA' });
    const error = await new Promise((resolve) => socket.on('connect_error', resolve));
    expect(error.message).toBe('unauthorized');
  });
});
