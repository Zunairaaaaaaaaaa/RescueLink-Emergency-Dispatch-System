// FR-11 / UC-9: Admin management of users, units, hospitals, nodes and roads.
// Records are disabled rather than deleted so history and foreign keys stay
// valid. Every change is audited (FR-12) and announced to dashboards.
const AppError = require('../utils/AppError');
const { validate, parseId } = require('../utils/validate');
const { AuthService, ROLES } = require('./AuthService');
const { UNIT_TYPES } = require('../models/unitRequirements');
const { EVENT_TYPES, actorOf } = require('../models/events');

const MAX_ROAD_SECONDS = 3600;

class AdminService {
  constructor({
    users, units, hospitals, nodes, roads, incidents, assignments, events, authService, transaction,
    notify = () => {}, now = () => Date.now(),
  }) {
    Object.assign(this, { users, units, hospitals, nodes, roads, incidents, assignments, events, authService, transaction, notify, now });
  }

  audit(admin, entity, id, before, after) {
    this.events.record({
      eventType: EVENT_TYPES.ADMIN_CHANGE, actor: actorOf(admin),
      oldValue: before ? { entity, id, ...before } : null,
      newValue: { entity, id, ...after },
      timestamp: new Date(this.now()).toISOString(),
    });
    this.notify('resources.changed', { entity, id });
  }

  enabledNode(v, field) {
    const id = v.values[field];
    if (id !== undefined) {
      const node = this.nodes.findById(id);
      v.check(field, node && node.enabled, 'Location does not exist or is disabled');
    }
  }

  // ---------- Users ----------

  listUsers() {
    return this.users.findAll();
  }

  async createUser(admin, body) {
    const v = validate(body)
      .string('name', { min: 2, max: 100, label: 'Name' })
      .email('email')
      .oneOf('role', ROLES, { label: 'Role' })
      .integer('unitId', { min: 1, optional: true, label: 'Unit' });
    const problem = AuthService.passwordProblem(body && body.password);
    if (problem) v.fail('password', problem);
    this.checkCrewLink(v, v.values.role, v.values.unitId, null);
    const fields = v.result();
    if (this.users.findByEmailWithSecrets(fields.email)) throw AppError.conflict('An account with this email already exists');

    const passwordHash = await this.authService.hashPassword(body.password);
    return this.transaction(() => {
      const user = this.users.create({ ...fields, unitId: fields.role === 'Unit Crew' ? fields.unitId : null, passwordHash });
      this.audit(admin, 'user', user.id, null, { name: user.name, email: user.email, role: user.role, unitId: user.unitId });
      return user;
    });
  }

  async updateUser(admin, rawId, body = {}) {
    body = body || {};
    const id = parseId(rawId, 'user id');
    const before = this.users.findById(id);
    if (!before) throw AppError.notFound('User not found');

    const v = validate(body)
      .string('name', { min: 2, max: 100, optional: true, label: 'Name' })
      .oneOf('role', ROLES, { optional: true, label: 'Role' })
      .integer('unitId', { min: 1, optional: true, label: 'Unit' })
      .boolean('enabled', { optional: true });
    if (body && body.email !== undefined) v.email('email');
    if (body && body.password !== undefined) {
      const problem = AuthService.passwordProblem(body.password);
      if (problem) v.fail('password', problem);
    }
    const role = v.values.role || before.role;
    const unitId = v.values.unitId !== undefined ? v.values.unitId : before.unitId;
    this.checkCrewLink(v, role, unitId, id);
    const fields = v.result();

    if (id === admin.id && (fields.enabled === false || (fields.role && fields.role !== 'Admin'))) {
      throw AppError.conflict('You cannot disable your own account or remove your own Admin role');
    }
    if (fields.email) {
      const other = this.users.findByEmailWithSecrets(fields.email);
      if (other && other.id !== id) throw AppError.conflict('An account with this email already exists');
    }

    const changes = { ...fields, unitId: role === 'Unit Crew' ? unitId : null };
    if (body.password !== undefined) changes.passwordHash = await this.authService.hashPassword(body.password);

    return this.transaction(() => {
      this.users.update(id, changes);
      const after = this.users.findById(id);
      this.audit(admin, 'user', id,
        { name: before.name, email: before.email, role: before.role, unitId: before.unitId, enabled: before.enabled },
        { name: after.name, email: after.email, role: after.role, unitId: after.unitId, enabled: after.enabled,
          ...(changes.passwordHash ? { passwordReset: true } : {}) });
      return after;
    });
  }

  // A crew account needs exactly one unit, and a unit has one crew login (SRS A5).
  checkCrewLink(v, role, unitId, userId) {
    if (role !== 'Unit Crew') return;
    if (!unitId) {
      v.fail('unitId', 'A Unit Crew account must be linked to a unit');
      return;
    }
    if (!this.units.findById(unitId)) {
      v.fail('unitId', 'Unit does not exist');
      return;
    }
    const linked = this.users.findByUnitId(unitId);
    if (linked && linked.id !== userId) v.fail('unitId', `That unit is already linked to ${linked.name}`);
  }

  // ---------- Units ----------

  listUnits() {
    return this.units.findAllWithPosition();
  }

  createUnit(admin, body) {
    const v = validate(body)
      .string('name', { min: 2, max: 40, label: 'Name' })
      .oneOf('type', UNIT_TYPES, { label: 'Type' })
      .integer('homeNode', { min: 1, label: 'Home location' });
    this.enabledNode(v, 'homeNode');
    const fields = v.result();
    if (this.units.findByName(fields.name)) throw AppError.conflict('A unit with this name already exists');

    return this.transaction(() => {
      const id = this.units.create(fields);
      this.audit(admin, 'unit', id, null, fields);
      return this.units.findById(id);
    });
  }

  updateUnit(admin, rawId, body) {
    const id = parseId(rawId, 'unit id');
    const before = this.units.findById(id);
    if (!before) throw AppError.notFound('Unit not found');

    const v = validate(body)
      .string('name', { min: 2, max: 40, optional: true, label: 'Name' })
      .oneOf('type', UNIT_TYPES, { optional: true, label: 'Type' })
      .integer('homeNode', { min: 1, optional: true, label: 'Home location' })
      .boolean('enabled', { optional: true });
    this.enabledNode(v, 'homeNode');
    const fields = v.result();

    const active = this.assignments.findActiveByUnit(id);
    // UC-9 A1: a unit on a job cannot be disabled or change type
    if (active && (fields.enabled === false || (fields.type && fields.type !== before.type))) {
      throw AppError.conflict(`${before.name} is on an active assignment (incident #${active.incidentId}) and cannot be disabled or retyped`);
    }
    if (fields.name) {
      const other = this.units.findByName(fields.name);
      if (other && other.id !== id) throw AppError.conflict('A unit with this name already exists');
    }

    return this.transaction(() => {
      this.units.update(id, fields);
      // A free unit moved to a new home station goes there
      if (fields.homeNode && !active) this.units.setCurrentNode(id, fields.homeNode);
      const after = this.units.findById(id);
      this.audit(admin, 'unit', id, pick(before, fields), pick(after, fields));
      return after;
    });
  }

  // ---------- Hospitals ----------

  listHospitals() {
    return this.hospitals.findAll();
  }

  createHospital(admin, body) {
    const v = validate(body)
      .string('name', { min: 2, max: 80, label: 'Name' })
      .integer('node', { min: 1, label: 'Location' })
      .integer('totalBeds', { min: 0, max: 5000, label: 'Total beds' })
      .integer('freeBeds', { min: 0, max: 5000, label: 'Free beds' });
    this.enabledNode(v, 'node');
    const { totalBeds, freeBeds } = v.values;
    if (totalBeds !== undefined && freeBeds !== undefined) {
      v.check('freeBeds', freeBeds <= totalBeds, 'Free beds cannot be more than total beds');
    }
    const fields = v.result();
    if (this.hospitals.findByName(fields.name)) throw AppError.conflict('A hospital with this name already exists');

    return this.transaction(() => {
      const id = this.hospitals.create(fields);
      this.audit(admin, 'hospital', id, null, fields);
      this.notify('hospital.beds', { hospitalId: id });
      return this.hospitals.findById(id);
    });
  }

  updateHospital(admin, rawId, body) {
    const id = parseId(rawId, 'hospital id');
    const before = this.hospitals.findById(id);
    if (!before) throw AppError.notFound('Hospital not found');

    const v = validate(body)
      .string('name', { min: 2, max: 80, optional: true, label: 'Name' })
      .integer('node', { min: 1, optional: true, label: 'Location' })
      .integer('totalBeds', { min: 0, max: 5000, optional: true, label: 'Total beds' })
      .integer('freeBeds', { min: 0, max: 5000, optional: true, label: 'Free beds' })
      .boolean('enabled', { optional: true });
    this.enabledNode(v, 'node');
    const totalBeds = v.values.totalBeds ?? before.totalBeds;
    const freeBeds = v.values.freeBeds ?? before.freeBeds;
    // SDS 6.3: available beds never negative and never above capacity
    v.check('freeBeds', freeBeds <= totalBeds, 'Free beds cannot be more than total beds');
    const fields = v.result();
    if (fields.name) {
      const other = this.hospitals.findByName(fields.name);
      if (other && other.id !== id) throw AppError.conflict('A hospital with this name already exists');
    }

    return this.transaction(() => {
      this.hospitals.update(id, fields);
      const after = this.hospitals.findById(id);
      this.audit(admin, 'hospital', id, pick(before, fields), pick(after, fields));
      this.notify('hospital.beds', { hospitalId: id });
      return after;
    });
  }

  // ---------- Nodes ----------

  listNodes() {
    return this.nodes.findAll();
  }

  createNode(admin, body) {
    const fields = validate(body)
      .string('name', { min: 1, max: 60, label: 'Name' })
      .number('latitude', { min: -90, max: 90, label: 'Latitude' })
      .number('longitude', { min: -180, max: 180, label: 'Longitude' })
      .result();
    if (this.nodes.findByName(fields.name)) throw AppError.conflict('A location with this name already exists');

    return this.transaction(() => {
      const id = this.nodes.create(fields);
      this.audit(admin, 'node', id, null, fields);
      return this.nodes.findById(id);
    });
  }

  updateNode(admin, rawId, body) {
    const id = parseId(rawId, 'node id');
    const before = this.nodes.findById(id);
    if (!before) throw AppError.notFound('Location not found');

    const fields = validate(body)
      .string('name', { min: 1, max: 60, optional: true, label: 'Name' })
      .number('latitude', { min: -90, max: 90, optional: true, label: 'Latitude' })
      .number('longitude', { min: -180, max: 180, optional: true, label: 'Longitude' })
      .boolean('enabled', { optional: true })
      .result();
    if (fields.name) {
      const other = this.nodes.findByName(fields.name);
      if (other && other.id !== id) throw AppError.conflict('A location with this name already exists');
    }
    if (fields.enabled === false) {
      const blockers = [
        [this.units.countAtNode(id), 'unit(s) based or parked there'],
        [this.hospitals.countAtNode(id), 'active hospital(s) there'],
        [this.incidents.countOpenAtNode(id), 'open incident(s) there'],
      ].filter(([count]) => count > 0).map(([count, text]) => `${count} ${text}`);
      if (blockers.length) throw AppError.conflict(`Cannot disable ${before.name}: ${blockers.join(', ')}`);
    }

    return this.transaction(() => {
      this.nodes.update(id, fields);
      const after = this.nodes.findById(id);
      this.audit(admin, 'node', id, pick(before, fields), pick(after, fields));
      return after;
    });
  }

  // ---------- Roads ----------

  listRoads() {
    return this.roads.findAll();
  }

  createRoad(admin, body) {
    const v = validate(body)
      .integer('fromNode', { min: 1, label: 'From' })
      .integer('toNode', { min: 1, label: 'To' })
      // UC-9 A2: invalid travel times are rejected
      .integer('travelSeconds', { min: 1, max: MAX_ROAD_SECONDS, label: 'Travel time (seconds)' });
    this.enabledNode(v, 'fromNode');
    this.enabledNode(v, 'toNode');
    const { fromNode, toNode } = v.values;
    if (fromNode !== undefined && fromNode === toNode) v.fail('toNode', 'A road must connect two different locations');
    const fields = v.result();
    if (this.roads.findBetween(fields.fromNode, fields.toNode)) {
      throw AppError.conflict('A road between these locations already exists');
    }

    return this.transaction(() => {
      const id = this.roads.create(fields);
      this.audit(admin, 'road', id, null, fields);
      return this.roads.findById(id);
    });
  }

  updateRoad(admin, rawId, body) {
    const id = parseId(rawId, 'road id');
    const before = this.roads.findById(id);
    if (!before) throw AppError.notFound('Road not found');
    const fields = validate(body)
      .integer('travelSeconds', { min: 1, max: MAX_ROAD_SECONDS, optional: true, label: 'Travel time (seconds)' })
      .boolean('enabled', { optional: true })
      .result();

    return this.transaction(() => {
      this.roads.update(id, fields);
      const after = this.roads.findById(id);
      this.audit(admin, 'road', id, pick(before, fields), pick(after, fields));
      return after;
    });
  }

  // ---------- Audit log (UC-10) ----------

  searchEvents(query = {}) {
    const filters = validate(query)
      .integer('incidentId', { min: 1, optional: true })
      .string('eventType', { optional: true, max: 40 })
      .string('actor', { optional: true, max: 100 })
      .string('from', { optional: true, max: 40 })
      .string('to', { optional: true, max: 40 })
      .integer('limit', { min: 1, max: 5000, optional: true })
      .result();
    return this.events.search(filters);
  }
}

// The fields that were part of the change, for a compact before/after log.
function pick(row, fields) {
  return Object.fromEntries(Object.keys(fields).map((key) => [key, row[key] === undefined ? null : row[key]]));
}

module.exports = AdminService;
