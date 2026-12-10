// FR-6 / SDS 7.4: nearest hospital with a free bed, reserved atomically.
const Dijkstra = require('./Dijkstra');
const { EVENT_TYPES, SYSTEM_ACTOR } = require('../models/events');

class HospitalService {
  constructor({
    hospitals, incidents, roads, events, transaction, config = {}, notify = () => {}, now = () => Date.now(),
  }) {
    this.hospitals = hospitals;
    this.bedStayMinutes = config.bedStayMinutes;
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

  // The patient of a resolved incident stays in their bed for
  // config.bedStayMinutes, then is discharged and the bed is free again.
  // No-op when the incident had no bed or the stay is already booked.
  // Must run inside a transaction.
  scheduleDischarge(incidentId) {
    const incident = this.incidents.findById(incidentId);
    if (!incident || !incident.hospitalId || !this.bedStayMinutes) return false;
    const dischargeAt = new Date(this.now() + this.bedStayMinutes * 60_000).toISOString();
    return this.hospitals.scheduleDischarge(incidentId, incident.hospitalId, dischargeAt);
  }

  // Run by the scheduler: frees the beds of patients whose stay is over.
  dischargeDue() {
    const at = new Date(this.now()).toISOString();
    return this.hospitals.findDueDischarges(at).filter((stay) => this.transaction(() => {
      if (!this.hospitals.markDischarged(stay.incidentId, at)) return false;
      this.hospitals.releaseBed(stay.hospitalId);
      this.events.record({
        eventType: EVENT_TYPES.PATIENT_DISCHARGED, actor: SYSTEM_ACTOR, incidentId: stay.incidentId,
        newValue: { hospitalId: stay.hospitalId, hospitalName: stay.hospitalName }, timestamp: at,
      });
      this.notify('hospital.beds', { hospitalId: stay.hospitalId });
      return true;
    }));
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
