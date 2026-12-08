
const Dijkstra = require('./Dijkstra');

const ALLOWED_TYPES = [
  'Ambulance',
  'Fire Truck',
  'Police Vehicle'
];

class DispatchError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

class DispatchService {
  constructor(db, units, roads) {
    this.db = db;
    this.units = units;
    this.roads = roads;
  }

  async dispatch(incidentId, requiredType) {
    if (!ALLOWED_TYPES.includes(requiredType)) {
      throw new DispatchError(400, 'Invalid emergency unit type');
    }

    const incident = this.db.prepare(
      'SELECT * FROM incidents WHERE id = ?'
    ).get(incidentId);

    if (!incident) {
      throw new DispatchError(404, 'Incident not found');
    }

    if (incident.state !== 'Reported') {
      throw new DispatchError(409, 'Incident is already assigned or closed');
    }

    const availableUnits = await this.units.findAvailable(requiredType);
    const enabledRoads = await this.roads.findEnabled();

    const dijkstra = new Dijkstra(enabledRoads);

    const candidates = availableUnits
      .map(unit => ({
        unit,
        route: dijkstra.shortestPath(
          unit.currentNode,
          incident.node
        )
      }))
      .filter(candidate => candidate.route !== null)
      .sort((a, b) =>
        a.route.seconds - b.route.seconds ||
        a.unit.id - b.unit.id
      );

    if (candidates.length === 0) {
      throw new DispatchError(
        409,
        'No available unit with a valid route'
      );
    }

    const selected = candidates[0];

    // Reserve the unit and create the assignment atomically.
    const assign = this.db.transaction(() => {
      const currentIncident = this.db.prepare(
        'SELECT state FROM incidents WHERE id = ?'
      ).get(incidentId);

      if (!currentIncident || currentIncident.state !== 'Reported') {
        throw new DispatchError(409, 'Incident is no longer available');
      }

      const reserved = this.db.prepare(`
        UPDATE units
        SET status = 'Busy'
        WHERE id = ?
        AND status = 'Available'
        AND enabled = 1
      `).run(selected.unit.id);

      if (reserved.changes !== 1) {
        throw new DispatchError(409, 'Unit is no longer available');
      }

      const result = this.db.prepare(`
        INSERT INTO assignments (
          incidentId,
          unitId,
          requiredType,
          route,
          etaSeconds
        )
        VALUES (?, ?, ?, ?, ?)
      `).run(
        incidentId,
        selected.unit.id,
        requiredType,
        JSON.stringify(selected.route.nodes),
        selected.route.seconds
      );

      this.db.prepare(`
        UPDATE incidents
        SET state = 'Assigned'
        WHERE id = ?
      `).run(incidentId);

      return {
        assignmentId: Number(result.lastInsertRowid),
        incidentId,
        unitId: selected.unit.id,
        unitName: selected.unit.name,
        unitType: selected.unit.type,
        route: selected.route.nodes,
        etaSeconds: selected.route.seconds,
        state: 'Assigned'
      };
    });

    return assign();
  }
}

module.exports = { DispatchService, DispatchError };
