const request = require('supertest');
const { buildTestApp, bearer } = require('../helpers');
const { summarise } = require('../../src/services/StatsService');

describe('summarise', () => {
  it('returns count, average and 90th percentile', () => {
    expect(summarise([])).toEqual({ count: 0, average: null, p90: null });
    expect(summarise([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])).toEqual({ count: 10, average: 55, p90: 90 });
  });
});

describe('GET /api/stats', () => {
  it('measures response times from real incident history', async () => {
    let clock = Date.parse('2026-12-01T10:00:00Z');
    const { app, db, container } = buildTestApp({ now: () => clock });
    const citizen = await bearer(app, 'citizen@demo.test');
    const crew = await bearer(app, 'amb-1@demo.test');

    await request(app).post('/api/incidents').set('Authorization', citizen)
      .send({ type: 'Medical', severity: 4, node: 6, description: 'Person collapsed' });
    clock += 10_000;
    container.services.dispatch.dispatchIncident(1); // assigned after 10 s
    clock += 5_000;
    await request(app).patch('/api/assignments/1/status').set('Authorization', crew).send({ state: 'En route' });
    container.services.simulator.tick(13);
    clock += 13_000;
    await request(app).patch('/api/assignments/1/status').set('Authorization', crew).send({ state: 'On scene' });
    clock += 60_000;
    await request(app).patch('/api/assignments/1/status').set('Authorization', crew).send({ state: 'Resolved' });

    const dispatcher = await bearer(app, 'dispatcher@demo.test');
    const res = await request(app).get('/api/stats').set('Authorization', dispatcher);
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({ incidents: 1, open: 0, resolved: 1, cancelled: 0 });
    expect(res.body.responseTimes).toEqual({
      toAssignment: { count: 1, average: 10, p90: 10 },
      toAcceptance: { count: 1, average: 5, p90: 5 },
      toOnScene: { count: 1, average: 28, p90: 28 },
      toResolution: { count: 1, average: 88, p90: 88 },
    });
    expect(res.body.byType).toEqual([
      { key: 'Fire', count: 0 }, { key: 'Road Accident', count: 0 }, { key: 'Medical', count: 1 },
    ]);
    expect(res.body.unitWorkload[0]).toEqual({ name: 'AMB-1', type: 'Ambulance', jobs: 1 });
    expect(res.body.hospitals.find((h) => h.name === 'Demo City Care').freeBeds).toBe(2);
    expect(res.body.perHour).toEqual([{ hour: '2026-12-01T10:00:00Z', count: 1 }]);

    const forbidden = await request(app).get('/api/stats').set('Authorization', citizen);
    expect(forbidden.status).toBe(403);
    db.close();
  });
});
