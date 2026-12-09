const { openDatabase } = require('../src/db/database');
const { seed } = require('../src/db/seed');
const { createContainer } = require('../src/container');
const { createApp } = require('../src/app');
const baseConfig = require('../src/config');

const PASSWORD = 'test-password1';

// Fast bcrypt and a fixed secret keep tests quick and deterministic.
const testConfig = { ...baseConfig, bcryptRounds: 4, jwtSecret: 'test-secret' };

function buildTestApp({ now } = {}) {
  const db = openDatabase(':memory:');
  seed(db, PASSWORD);
  const container = createContainer({ db, config: testConfig, now });
  return { db, container, app: createApp(container) };
}

module.exports = { PASSWORD, testConfig, buildTestApp };
