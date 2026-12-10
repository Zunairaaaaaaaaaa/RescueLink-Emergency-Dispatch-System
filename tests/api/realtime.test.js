const http = require('http');
const request = require('supertest');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');
const { attachRealtime } = require('../../src/realtime/socketServer');
const { buildTestApp, bearer } = require('../helpers');

// SDS 13.2: Socket.IO notifications reach the right users only.
describe('Socket.IO events', () => {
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

  async function socketFor(auth) {
    const socket = connect(url, { auth: { token: auth.replace('Bearer ', '') }, transports: ['websocket'] });
    sockets.push(socket);
    await new Promise((resolve, reject) => {
      socket.on('connect', resolve);
      socket.on('connect_error', reject);
    });
    return socket;
  }

  const record = (socket, events) => {
    const seen = [];
    events.forEach((name) => socket.on(name, (payload) => seen.push([name, payload])));
    return seen;
  };

  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  it('rejects a connection without a valid token', async () => {
    const socket = connect(url, { auth: { token: 'junk' }, transports: ['websocket'] });
    sockets.push(socket);
    const error = await new Promise((resolve) => socket.on('connect_error', resolve));
    expect(error.message).toBe('unauthorized');
  });

  it('sends incident events to staff, the reporter and the assigned crew only', async () => {
    const citizenAuth = await bearer(app, 'citizen@demo.test');
    await request(app).post('/api/auth/signup').send({ name: 'Other', email: 'o@x.test', password: 'rescue2026' });
    const names = ['incident:created', 'incident:assigned', 'incident:state', 'alert:dispatcher'];

    const dispatcher = record(await socketFor(await bearer(app, 'dispatcher@demo.test')), names);
    const reporter = record(await socketFor(citizenAuth), names);
    const otherCitizen = record(await socketFor(await bearer(app, 'o@x.test', 'rescue2026')), names);
    const ambCrew = record(await socketFor(await bearer(app, 'amb-1@demo.test')), names);
    const fireCrew = record(await socketFor(await bearer(app, 'fire-1@demo.test')), names);

    await request(app).post('/api/incidents').set('Authorization', citizenAuth)
      .send({ type: 'Medical', severity: 3, node: 6, description: 'Person collapsed' });
    await settle();

    expect(dispatcher.map(([n]) => n)).toEqual(['incident:created', 'incident:state', 'incident:assigned']);
    expect(dispatcher[2][1]).toEqual({ incidentId: 1, assignmentId: 1, unitId: 1 });
    expect(reporter.map(([n]) => n)).toEqual(['incident:state', 'incident:assigned']);
    expect(ambCrew.map(([n]) => n)).toContain('incident:assigned');
    expect(otherCitizen).toEqual([]);
    expect(fireCrew).toEqual([]);
  });

  it('streams unit positions to the reporter and alerts dispatchers', async () => {
    const citizenAuth = await bearer(app, 'citizen@demo.test');
    const reporter = record(await socketFor(citizenAuth), ['unit:position']);
    const dispatcher = record(await socketFor(await bearer(app, 'dispatcher@demo.test')), ['alert:dispatcher']);
    const admin = record(await socketFor(await bearer(app, 'admin@demo.test')), ['alert:dispatcher']);

    await request(app).post('/api/incidents').set('Authorization', citizenAuth)
      .send({ type: 'Medical', severity: 3, node: 6, description: 'Person collapsed' });
    const amb = await bearer(app, 'amb-1@demo.test');
    await request(app).patch('/api/assignments/1/status').set('Authorization', amb).send({ state: 'En route' });
    container.services.simulator.tick(13);

    db.prepare("UPDATE units SET enabled = 0 WHERE type = 'Ambulance'").run();
    await request(app).post('/api/incidents').set('Authorization', citizenAuth)
      .send({ type: 'Medical', severity: 3, node: 6, description: 'Second person collapsed' });
    await settle();

    expect(reporter.at(-1)).toEqual(['unit:position', expect.objectContaining({ unitId: 1, arrived: true, nodeId: 6 })]);
    expect(dispatcher).toEqual([['alert:dispatcher', expect.objectContaining({ incidentId: 2, level: 'warning' })]]);
    expect(admin).toEqual([]);
  });
});
