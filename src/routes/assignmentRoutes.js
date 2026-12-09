const express = require('express');
const { authorize } = require('../middleware/auth');

// UC-5: the crew's current assignment and status updates (SRS 7.2).
function assignmentRoutes({ services, requireAuth }) {
  const router = express.Router();
  router.use(requireAuth, authorize('Unit Crew'));

  router.get('/mine', (req, res) => {
    res.json(services.assignments.getMine(req.user));
  });

  router.patch('/:id/status', (req, res) => {
    res.json(services.assignments.updateStatus(req.user, req.params.id, req.body));
  });

  return router;
}

module.exports = assignmentRoutes;
