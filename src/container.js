// Builds repositories and services once and wires them together.
const EventEmitter = require('events');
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
const HospitalRepository = require('./repositories/HospitalRepository');
const StatsRepository = require('./repositories/StatsRepository');
const { AuthService } = require('./services/AuthService');
const { IncidentService } = require('./services/IncidentService');
const QueueService = require('./services/QueueService');
const { DispatchService } = require('./services/DispatchService');
const HospitalService = require('./services/HospitalService');
const MovementSimulator = require('./services/MovementSimulator');
const AssignmentService = require('./services/AssignmentService');
const EscalationService = require('./services/EscalationService');
const AdminService = require('./services/AdminService');
const { StatsService } = require('./services/StatsService');
const Scheduler = require('./services/Scheduler');

// autoDispatch: run dispatch as soon as an incident is reported or a unit is
// freed (UC-4). Tests that need incidents to stay "Reported" turn it off.
function createContainer({
  db = openDatabase(':memory:'), config = defaultConfig, now = () => Date.now(), autoDispatch = true,
} = {}) {
  const transaction = createTransaction(db);

  // Services publish domain events here; real-time delivery and automatic
  // dispatch subscribe. Events go out only after the transaction commits.
  const bus = new EventEmitter();
  bus.setMaxListeners(50);
  const notify = (name, payload) => transaction.afterCommit(() => bus.emit(name, payload));

  const repositories = {
    users: new UserRepository(db),
    units: new UnitRepository(db),
    roads: new RoadRepository(db),
    nodes: new NodeRepository(db),
    incidents: new IncidentRepository(db),
    assignments: new AssignmentRepository(db),
    events: new EventLogRepository(db),
    hospitals: new HospitalRepository(db),
    stats: new StatsRepository(db),
  };
  const shared = { ...repositories, transaction, config, notify, now };

  const services = {};
  services.auth = new AuthService(repositories.users, config, { now });
  services.incidents = new IncidentService(shared);
  services.queue = new QueueService(shared);
  services.dispatch = new DispatchService({ ...shared, incidentService: services.incidents, queue: services.queue });
  services.hospitals = new HospitalService(shared);
  services.simulator = new MovementSimulator(shared);
  services.assignments = new AssignmentService({
    ...shared,
    incidentService: services.incidents,
    hospitalService: services.hospitals,
    simulator: services.simulator,
  });

  services.escalation = new EscalationService({ ...shared, dispatchService: services.dispatch });
  services.admin = new AdminService({ ...shared, authService: services.auth });
  services.stats = new StatsService(shared);

  // A freed unit stops moving and may be needed by a waiting incident.
  bus.on('unit.released', ({ unitId }) => services.simulator.stop(unitId));
  if (autoDispatch) {
    bus.on('incident.created', () => services.dispatch.dispatchCycle());
    bus.on('unit.released', () => services.dispatch.dispatchCycle());
  }
  // Registered after dispatch: a unit that was just given a new job stays put.
  bus.on('unit.released', ({ unitId }) => services.simulator.returnHome(unitId));

  // Started by server.js only, never in tests.
  const scheduler = new Scheduler()
    .every(1, 'unit movement', () => services.simulator.tick())
    .every(1, 'escalation check', () => services.escalation.checkDeadlines())
    .every(config.dispatchRetrySeconds, 'dispatch retry', () => services.dispatch.dispatchCycle())
    .every(5, 'patient discharge', () => services.hospitals.dischargeDue());
  if (config.autoAcceptSeconds > 0) {
    scheduler.every(1, 'demo auto-accept', () => services.assignments.autoAcceptDue(config.autoAcceptSeconds));
  }

  return { db, config, now, transaction, bus, repositories, services, scheduler };
}

module.exports = { createContainer };
