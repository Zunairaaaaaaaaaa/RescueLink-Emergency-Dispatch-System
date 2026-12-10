const { actorOf } = require('../models/events');

class IncidentController {
  constructor(incidentService, dispatchService) {
    this.incidents = incidentService;
    this.dispatch = dispatchService;
  }

  retryDispatch = (req, res) => {
    const result = this.dispatch.retry(req.params.id, actorOf(req.user));
    res.json({ ...result, incident: this.incidents.getIncident(req.user, req.params.id) });
  };

  create = async (req, res) => {
    res.status(201).json({ incident: await this.incidents.createIncident(req.user, req.body) });
  };

  mine = (req, res) => {
    res.json({ incidents: this.incidents.listMine(req.user) });
  };

  list = (req, res) => {
    res.json({ incidents: this.incidents.listAll(req.query) });
  };

  get = (req, res) => {
    res.json({ incident: this.incidents.getIncident(req.user, req.params.id) });
  };

  events = (req, res) => {
    res.json({ events: this.incidents.getEvents(req.user, req.params.id) });
  };

  cancel = async (req, res) => {
    res.json({ incident: await this.incidents.cancel(req.user, req.params.id, req.body) });
  };
}

module.exports = IncidentController;
