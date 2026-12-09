const express = require('express');

// Read-only city graph for any logged-in user (location picker, live map).
// Admin create/update/disable endpoints are added in Phase 6.
function mapRoutes({ repositories, requireAuth }) {
  const router = express.Router();

  // requireAuth is per route: this router is mounted on /api, and a
  // router-wide guard would turn unknown /api paths into 401 instead of 404.
  router.get('/nodes', requireAuth, (req, res) => {
    const enabledOnly = req.user.role !== 'Admin';
    res.json({ nodes: repositories.nodes.findAll({ enabledOnly }) });
  });

  router.get('/roads', requireAuth, (req, res) => {
    res.json({ roads: repositories.roads.findEnabled() });
  });

  return router;
}

module.exports = mapRoutes;
