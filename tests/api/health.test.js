const request = require('supertest');
const { createApp } = require('../../src/app');

describe('GET /api/health', () => {
  it('returns status ok', async () => {
    const res = await request(createApp()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('returns 404 JSON for unknown API routes', async () => {
    const res = await request(createApp()).get('/api/nothing-here');
    expect(res.status).toBe(404);
  });
});
