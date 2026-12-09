require('dotenv').config({ quiet: true });

const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in production (NFR-7)');
}

module.exports = {
  port: Number(process.env.PORT) || 3000,
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  dbFile: process.env.DB_FILE || './data/rescuelink.db',
  seedPassword: process.env.SEED_PASSWORD || '',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS) || 10,
  // UC-1 A3: lock the account after this many failed logins
  maxFailedLogins: 5,
  lockMinutes: 5,
  // UC-2 A2: report limit per citizen
  reportRateLimit: {
    max: Number(process.env.REPORT_LIMIT) || 5,
    windowMinutes: Number(process.env.REPORT_LIMIT_MINUTES) || 10,
  },
};
