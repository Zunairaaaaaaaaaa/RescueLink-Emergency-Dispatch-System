// FR-3 / UC-4 step 1: open incidents in priority order.
// The queue is rebuilt from the database on each call, so it is always in step
// with stored data and survives a server restart (NFR-5).
const PriorityQueue = require('../models/PriorityQueue');
const { priorityScore, compareIncidents } = require('../models/incidentPriority');

class QueueService {
  constructor({ incidents, nodes, config, now = () => Date.now() }) {
    this.incidents = incidents;
    this.nodes = nodes;
    this.agingSeconds = config.priorityAgingSeconds;
    this.now = now;
  }

  // Raw incidents, highest priority first.
  ordered() {
    const queue = new PriorityQueue(compareIncidents(this.agingSeconds));
    for (const incident of this.incidents.findOpen()) queue.push(incident);
    return queue.toSortedArray();
  }

  // Dispatcher view with score, waiting time and still-needed unit types.
  getQueue() {
    const now = this.now();
    return this.ordered().map((incident, index) => {
      const node = this.nodes.findById(incident.node);
      return {
        position: index + 1,
        id: incident.id,
        type: incident.type,
        severity: incident.severity,
        state: incident.state,
        node: incident.node,
        nodeName: node ? node.name : null,
        description: incident.description,
        escalationCount: incident.escalationCount,
        createdAt: incident.createdAt,
        waitingSeconds: Math.max(0, Math.floor((now - Date.parse(incident.createdAt)) / 1000)),
        priorityScore: Number(priorityScore(incident, now, this.agingSeconds).toFixed(2)),
        pendingTypes: this.incidents.findPendingRequirements(incident.id).map((r) => r.requiredType),
      };
    });
  }
}

module.exports = QueueService;
