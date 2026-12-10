const express = require('express');
const { authorize } = require('../middleware/auth');

// Read-only unit and hospital lists for the dispatcher dashboard (UC-6).
// Admin create/update/disable endpoints are added in Phase 6.
function resourceRoutes({ repositories, services, requireAuth }) {
  const router = express.Router();
  const staff = [requireAuth, authorize('Dispatcher', 'Admin')];

  // Moving units report their position between nodes.
  router.get('/units', ...staff, (req, res) => {
    const units = repositories.units.findAllWithPosition().map((unit) => {
      const live = services.simulator.positionOf(unit.id);
      return live ? { ...unit, latitude: live.latitude, longitude: live.longitude, moving: true } : { ...unit, moving: false };
    });
    res.json({ units });
  });

  router.get('/hospitals', ...staff, (req, res) => {
    res.json({ hospitals: repositories.hospitals.findAll() });
  });

  return router;
}

module.exports = resourceRoutes;
