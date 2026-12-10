const express = require('express');

// No-login emergency path: report as a guest and follow it with a private
// tracking code. Everything else in the API still requires sign-in.
function publicRoutes({ services, repositories }) {
  const router = express.Router();

  // Locations only (no roads, units or incidents), for the report form map.
  router.get('/nodes', (req, res) => {
    const nodes = repositories.nodes.findAll({ enabledOnly: true })
      .map(({ id, name, latitude, longitude }) => ({ id, name, latitude, longitude }));
    res.json({ nodes });
  });

  router.post('/incidents', async (req, res) => {
    res.status(201).json(await services.incidents.createGuestIncident(req.body, req.ip));
  });

  // The tracking code travels in a header, never in a URL, so it does not end
  // up in proxy or server access logs.
  const codeOf = (req) => req.get('x-tracking-code');

  router.get('/track', (req, res) => {
    res.json({ incident: services.incidents.trackByCode(codeOf(req)) });
  });

  router.patch('/track/cancel', (req, res) => {
    res.json({ incident: services.incidents.cancelByCode(codeOf(req)) });
  });

  return router;
}

module.exports = publicRoutes;
