require('dotenv').config({ quiet: true });

const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in production (NFR-7)');
}

// A whole number >= 0 from the environment, or the fallback.
function wholeNumber(name, fallback) {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isInteger(value) && value >= 0 ? value : fallback;
}

module.exports = {
  port: Number(process.env.PORT) || 3000,
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  dbFile: process.env.DB_FILE || './data/rescuelink.db',
  seedPassword: process.env.SEED_PASSWORD || '',
  // Demo fleet: units of each type kept at every node (missing ones are added at startup).
  // 0 is allowed and adds none of that type.
  fleetPerNode: {
    Ambulance: wholeNumber('AMBULANCES_PER_NODE', 5),
    'Fire Truck': wholeNumber('FIRE_TRUCKS_PER_NODE', 2),
    'Police Vehicle': wholeNumber('POLICE_PER_NODE', 2),
  },
  // How long an admitted patient keeps a hospital bed before discharge
  bedStayMinutes: Number(process.env.BED_STAY_MINUTES) || 30,
  // Demo only: crews accept new jobs automatically after this many seconds (0 = off)
  autoAcceptSeconds: wholeNumber('AUTO_ACCEPT_SECONDS', 0),
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS) || 10,
  // UC-1 A3: lock the account after this many failed logins
  maxFailedLogins: 5,
  lockMinutes: 5,
  // FR-3: every this many seconds of waiting adds one to the priority score
  priorityAgingSeconds: Number(process.env.PRIORITY_AGING_SECONDS) || 300,
  // How often the server retries incidents still waiting for a unit
  dispatchRetrySeconds: Number(process.env.DISPATCH_RETRY_SECONDS) || 5,
  // FR-9 / Appendix B: multiply escalation time limits (0.1 = ten times faster for demos)
  escalationTimeFactor: Number(process.env.ESCALATION_TIME_FACTOR) || 1,
  // FR-8: simulated seconds per one-second tick (raise to speed up demos)
  simSpeed: Number(process.env.SIM_SPEED) || 1,
  // Guest (no-login) reports: limit per network address and per phone number
  guestReportLimit: {
    max: Number(process.env.GUEST_REPORT_LIMIT) || 3,
    windowMinutes: Number(process.env.GUEST_REPORT_LIMIT_MINUTES) || 10,
  },
  // Set when running behind a reverse proxy so the real client address is used
  trustProxy: process.env.TRUST_PROXY === 'true',
  // UC-2 A2: report limit per citizen
  reportRateLimit: {
    max: Number(process.env.REPORT_LIMIT) || 5,
    windowMinutes: Number(process.env.REPORT_LIMIT_MINUTES) || 10,
  },
};
