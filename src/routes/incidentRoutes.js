const express = require('express');
const IncidentController = require('../controllers/IncidentController');
const { authorize } = require('../middleware/auth');
const { actorOf } = require('../models/events');

function incidentRoutes({ services, requireAuth }) {
  const router = express.Router();
  const controller = new IncidentController(services.incidents, services.dispatch);

  router.use(requireAuth);
  router.post('/', authorize('Citizen'), controller.create);
  router.get('/mine', authorize('Citizen'), controller.mine);
  router.get('/', authorize('Dispatcher', 'Admin'), controller.list);
  router.get('/:id', controller.get);
  router.get('/:id/events', authorize('Dispatcher', 'Admin'), controller.events);
  router.patch('/:id/cancel', authorize('Citizen', 'Dispatcher'), controller.cancel);
  router.post('/:id/dispatch', authorize('Dispatcher'), controller.retryDispatch);
  // UC-7: ranked free units, then the override itself
  router.get('/:id/candidates', authorize('Dispatcher'), (req, res) => {
    res.json({ candidates: services.dispatch.candidatesFor(req.params.id, req.query) });
  });
  router.post('/:id/override', authorize('Dispatcher'), (req, res) => {
    const assignment = services.dispatch.override(req.params.id, req.body, actorOf(req.user));
    res.status(201).json({ assignment, incident: services.incidents.getIncident(req.user, req.params.id) });
  });
  router.patch('/:id/resolve', authorize('Dispatcher'), (req, res) => {
    res.json({ incident: services.assignments.resolveIncident(req.user, req.params.id) });
  });

  return router;
}

module.exports = incidentRoutes;
