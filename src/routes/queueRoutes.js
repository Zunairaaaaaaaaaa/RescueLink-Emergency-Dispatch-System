const express = require('express');
const { authorize } = require('../middleware/auth');

// GET /api/queue: open incidents, highest priority first (FR-3).
function queueRoutes({ services, requireAuth }) {
  const router = express.Router();
  router.get('/', requireAuth, authorize('Dispatcher', 'Admin'), (req, res) => {
    res.json({ queue: services.queue.getQueue() });
  });
  return router;
}

module.exports = queueRoutes;
