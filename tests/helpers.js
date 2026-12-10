const { openDatabase } = require('../src/db/database');
const { seed } = require('../src/db/seed');
const { createContainer } = require('../src/container');
const { createApp } = require('../src/app');
const baseConfig = require('../src/config');

const PASSWORD = 'test-password1';

// Fast bcrypt and a fixed secret keep tests quick and deterministic. The
// tunable limits are pinned to their SRS defaults so a developer's .env
// (e.g. a raised REPORT_LIMIT for demos) cannot change test results.
const testConfig = {
  ...baseConfig,
  bcryptRounds: 4,
  jwtSecret: 'test-secret',
  priorityAgingSeconds: 300,
  dispatchRetrySeconds: 5,
  escalationTimeFactor: 1,
  simSpeed: 1,
  bedStayMinutes: 30,
  autoAcceptSeconds: 0,
  reportRateLimit: { max: 5, windowMinutes: 10 },
  guestReportLimit: { max: 3, windowMinutes: 10 },
};

function buildTestApp({ now, autoDispatch = false } = {}) {
  const db = openDatabase(':memory:');
  seed(db, PASSWORD);
  const container = createContainer({ db, config: testConfig, now, autoDispatch });
  return { db, container, app: createApp(container) };
}

// Logs in a seeded demo user and returns an "Authorization" header value.
async function bearer(app, email, password = PASSWORD) {
  const request = require('supertest');
  const res = await request(app).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return `Bearer ${res.body.token}`;
}

module.exports = { PASSWORD, testConfig, buildTestApp, bearer };
