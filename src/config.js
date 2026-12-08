
require('dotenv').config();

module.exports = {
  port: Number(process.env.PORT) || 3000,
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret',
  dbFile: process.env.DB_FILE || './data/rescuelink.db',
  seedPassword: process.env.SEED_PASSWORD || ''
};
