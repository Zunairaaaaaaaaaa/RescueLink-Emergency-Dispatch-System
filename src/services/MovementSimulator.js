// FR-8 / SDS 5.7: simulated unit movement. One tick = one simulated second
// (SRS 1.3) times config.simSpeed. Each node a unit reaches is saved, so after
// a restart movement resumes from the last node (NFR-5).
//
// Publishes unit.position { unitId, unitName, unitType, incidentId, nodeId,
//   latitude, longitude, remainingSeconds, arrived, returning }.
// incidentId is null while a unit drives back to base.
const Dijkstra = require('./Dijkstra');

class MovementSimulator {
  constructor({ units, nodes, roads, assignments, incidents, config, notify = () => {} }) {
    this.units = units;
    this.nodes = nodes;
    this.roads = roads;
    this.assignments = assignments;
    this.incidents = incidents;
    this.speed = config.simSpeed;
    this.notify = notify;
    this.trips = new Map(); // unitId -> trip
  }

  isMoving(unitId) {
    return this.trips.has(unitId);
  }

  // Starts moving the unit of an "En route" assignment towards its incident.
  // Returns false when no route exists.
  start(assignmentId) {
    const assignment = this.assignments.findById(assignmentId);
    if (!assignment || assignment.state !== 'En route') return false;
    const unit = this.units.findById(assignment.unitId);
    const incident = this.incidents.findById(assignment.incidentId);

    const graph = new Dijkstra(this.roads.findEnabled());
    const route = graph.shortestPath(unit.currentNode, incident.node);
    if (!route) return false;
    this.assignments.updateRoute(assignmentId, route.nodes, route.seconds);

    const legs = route.nodes.slice(1).map((node, i) => graph.edgeSeconds(route.nodes[i], node));
    this.trips.set(unit.id, {
      unit, incidentId: incident.id, path: route.nodes, legs, leg: 0, elapsed: 0, remaining: route.seconds,
    });
    if (legs.length === 0) this.arrive(unit.id);
    else this.publish(unit.id);
    return true;
  }

  // Drives a free unit back to its home node after a job, so each base keeps
  // its share of the fleet. The unit stays Available on the way and can be
  // dispatched from wherever it is; the trip then ends (see tick).
  // Returns false when there is nothing to do.
  returnHome(unitId) {
    const unit = this.units.findById(unitId);
    if (!unit || !unit.enabled || unit.status !== 'Available' || this.isMoving(unitId)) return false;
    if (unit.currentNode === unit.homeNode) return false;

    const graph = new Dijkstra(this.roads.findEnabled());
    const route = graph.shortestPath(unit.currentNode, unit.homeNode);
    if (!route) return false;
    const legs = route.nodes.slice(1).map((node, i) => graph.edgeSeconds(route.nodes[i], node));
    this.trips.set(unit.id, {
      unit, incidentId: null, returning: true, path: route.nodes, legs, leg: 0, elapsed: 0, remaining: route.seconds,
    });
    this.publish(unit.id);
    return true;
  }

  stop(unitId) {
    this.trips.delete(unitId);
  }

  // Advances every moving unit by `seconds` of simulated time.
  tick(seconds = this.speed) {
    for (const unitId of [...this.trips.keys()]) {
      const trip = this.trips.get(unitId);
      // A returning unit that was given a new job stops where it is
      if (trip.returning && this.units.findById(unitId).status !== 'Available') {
        this.trips.delete(unitId);
        continue;
      }
      trip.elapsed += seconds;
      trip.remaining = Math.max(0, trip.remaining - seconds);
      while (trip.leg < trip.legs.length && trip.elapsed >= trip.legs[trip.leg]) {
        trip.elapsed -= trip.legs[trip.leg];
        trip.leg += 1;
        this.units.setCurrentNode(unitId, trip.path[trip.leg]);
      }
      if (trip.leg >= trip.legs.length) this.arrive(unitId);
      else this.publish(unitId);
    }
  }

  arrive(unitId) {
    const trip = this.trips.get(unitId);
    this.trips.delete(unitId);
    const node = this.nodes.findById(trip.path[trip.path.length - 1]);
    this.notify('unit.position', this.payload(trip, node.latitude, node.longitude, node.id, true));
  }

  // Position between the last node reached and the next one.
  positionOf(unitId) {
    const trip = this.trips.get(unitId);
    if (!trip) return null;
    const from = this.nodes.findById(trip.path[trip.leg]);
    const to = this.nodes.findById(trip.path[Math.min(trip.leg + 1, trip.path.length - 1)]);
    const legSeconds = trip.legs[trip.leg] || 1;
    const t = Math.min(1, trip.elapsed / legSeconds);
    return {
      nodeId: from.id,
      latitude: from.latitude + (to.latitude - from.latitude) * t,
      longitude: from.longitude + (to.longitude - from.longitude) * t,
    };
  }

  publish(unitId) {
    const trip = this.trips.get(unitId);
    const { latitude, longitude, nodeId } = this.positionOf(unitId);
    this.notify('unit.position', this.payload(trip, latitude, longitude, nodeId, false));
  }

  payload(trip, latitude, longitude, nodeId, arrived) {
    return {
      unitId: trip.unit.id, unitName: trip.unit.name, unitType: trip.unit.type, incidentId: trip.incidentId,
      nodeId, latitude, longitude, remainingSeconds: arrived ? 0 : Math.ceil(trip.remaining), arrived,
      returning: Boolean(trip.returning),
    };
  }

  // NFR-5: resume units that were travelling when the server stopped, and
  // send free units that are away from base back home.
  restore() {
    for (const assignment of this.assignments.findByState('En route')) {
      if (!this.isMoving(assignment.unitId)) this.start(assignment.id);
    }
    for (const unit of this.units.findAwayFromHome()) this.returnHome(unit.id);
  }
}

module.exports = MovementSimulator;
