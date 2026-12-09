const express = require('express');
const IncidentController = require('../controllers/IncidentController');
const { authorize } = require('../middleware/auth');

function incidentRoutes({ services, requireAuth }) {
  const router = express.Router();
  const controller = new IncidentController(services.incidents);

  router.use(requireAuth);
  router.post('/', authorize('Citizen'), controller.create);
  router.get('/mine', authorize('Citizen'), controller.mine);
  router.get('/', authorize('Dispatcher', 'Admin'), controller.list);
  router.get('/:id', controller.get);
  router.get('/:id/events', authorize('Dispatcher', 'Admin'), controller.events);
  router.patch('/:id/cancel', authorize('Citizen', 'Dispatcher'), controller.cancel);

  return router;
}

module.exports = incidentRoutes;
