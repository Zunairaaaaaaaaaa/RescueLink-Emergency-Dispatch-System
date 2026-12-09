// Builds repositories and services once and wires them together.
const defaultConfig = require('./config');
const { openDatabase } = require('./db/database');
const UserRepository = require('./repositories/UserRepository');
const UnitRepository = require('./repositories/UnitRepository');
const RoadRepository = require('./repositories/RoadRepository');
const { AuthService } = require('./services/AuthService');
const { DispatchService } = require('./services/DispatchService');

function createContainer({ db = openDatabase(':memory:'), config = defaultConfig, now } = {}) {
  const repositories = {
    users: new UserRepository(db),
    units: new UnitRepository(db),
    roads: new RoadRepository(db),
  };

  const services = {
    auth: new AuthService(repositories.users, config, { now }),
    dispatch: new DispatchService(db, repositories.units, repositories.roads),
  };

  return { db, config, repositories, services };
}

module.exports = { createContainer };
