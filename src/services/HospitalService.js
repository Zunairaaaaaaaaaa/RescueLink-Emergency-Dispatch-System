// FR-6 / SDS 7.4: nearest hospital with a free bed, reserved atomically.
const Dijkstra = require('./Dijkstra');
const { EVENT_TYPES } = require('../models/events');

class HospitalService {
  constructor({ hospitals, incidents, roads, events, transaction, notify = () => {}, now = () => Date.now() }) {
    this.hospitals = hospitals;
    this.incidents = incidents;
    this.roads = roads;
    this.events = events;
    this.transaction = transaction;
    this.notify = notify;
    this.now = now;
  }

  // Hospitals with free beds reachable from the node, nearest first (ties: lower id).
  rankAvailable(fromNode) {
    const graph = new Dijkstra(this.roads.findEnabled());
    return this.hospitals.findAvailable()
      .map((hospital) => ({ hospital, route: graph.shortestPath(fromNode, hospital.node) }))
      .filter((candidate) => candidate.route !== null)
      .sort((a, b) => a.route.seconds - b.route.seconds || a.hospital.id - b.hospital.id);
  }

  findNearestAvailableHospital(fromNode) {
    const [nearest] = this.rankAvailable(fromNode);
    return nearest ? { ...nearest.hospital, travelSeconds: nearest.route.seconds } : null;
  }

  // Picks and reserves a bed for the incident once. Returns the hospital, or
  // null and alerts the dispatcher when none has capacity (UC-5 A2).
  reserveBed(incidentId, actor) {
    return this.transaction(() => {
      const incident = this.incidents.findById(incidentId);
      if (incident.hospitalId) return this.hospitals.findById(incident.hospitalId);

      const at = new Date(this.now()).toISOString();
      for (const { hospital, route } of this.rankAvailable(incident.node)) {
        if (!this.hospitals.reserveBed(hospital.id)) continue; // taken meanwhile; try next
        this.incidents.setHospital(incidentId, hospital.id);
        this.events.record({
          eventType: EVENT_TYPES.HOSPITAL_SELECTED, actor, incidentId,
          newValue: { hospitalId: hospital.id, hospitalName: hospital.name, travelSeconds: route.seconds },
          timestamp: at,
        });
        this.notify('hospital.beds', { hospitalId: hospital.id });
        return this.hospitals.findById(hospital.id);
      }

      this.events.record({
        eventType: EVENT_TYPES.NO_HOSPITAL_CAPACITY, actor, incidentId,
        newValue: { reason: 'No reachable hospital has a free bed' }, timestamp: at,
      });
      this.notify('dispatcher.alert', {
        incidentId, level: 'critical', message: `Incident #${incidentId}: no hospital has a free bed.`,
      });
      return null;
    });
  }
}

module.exports = HospitalService;
