// Builds repositories and services once and wires them together.
const defaultConfig = require('./config');
const { openDatabase } = require('./db/database');
const { createTransaction } = require('./repositories/transaction');
const UserRepository = require('./repositories/UserRepository');
const UnitRepository = require('./repositories/UnitRepository');
const RoadRepository = require('./repositories/RoadRepository');
const NodeRepository = require('./repositories/NodeRepository');
const IncidentRepository = require('./repositories/IncidentRepository');
const AssignmentRepository = require('./repositories/AssignmentRepository');
const EventLogRepository = require('./repositories/EventLogRepository');
const { AuthService } = require('./services/AuthService');
const { IncidentService } = require('./services/IncidentService');
const { DispatchService } = require('./services/DispatchService');

function createContainer({ db = openDatabase(':memory:'), config = defaultConfig, now = () => Date.now() } = {}) {
  const transaction = createTransaction(db);
  const repositories = {
    users: new UserRepository(db),
    units: new UnitRepository(db),
    roads: new RoadRepository(db),
    nodes: new NodeRepository(db),
    incidents: new IncidentRepository(db),
    assignments: new AssignmentRepository(db),
    events: new EventLogRepository(db),
  };

  const services = {
    auth: new AuthService(repositories.users, config, { now }),
    incidents: new IncidentService({ ...repositories, transaction, config, now }),
    dispatch: new DispatchService(db, repositories.units, repositories.roads),
  };

  return { db, config, now, transaction, repositories, services };
}

module.exports = { createContainer };
