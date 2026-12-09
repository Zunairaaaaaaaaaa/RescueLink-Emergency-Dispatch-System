const express = require('express');
const { authorize } = require('../middleware/auth');

// FR-11 / SRS 7.2: Admin create / update / disable. DELETE disables the
// record instead of removing it, so audit history stays complete.
function adminRoutes({ services, requireAuth }) {
  const router = express.Router();
  const admin = services.admin;
  const adminOnly = [requireAuth, authorize('Admin')];

  const resource = (path, { list, create, update }) => {
    if (list) router.get(path, ...adminOnly, (req, res) => res.json({ items: list() }));
    router.post(path, ...adminOnly, async (req, res) => res.status(201).json({ item: await create(req.user, req.body) }));
    router.patch(`${path}/:id`, ...adminOnly, async (req, res) => res.json({ item: await update(req.user, req.params.id, req.body) }));
    router.delete(`${path}/:id`, ...adminOnly, async (req, res) =>
      res.json({ item: await update(req.user, req.params.id, { enabled: false }) }));
  };

  resource('/users', { list: () => admin.listUsers(), create: (u, b) => admin.createUser(u, b), update: (u, id, b) => admin.updateUser(u, id, b) });
  // GET /units, /hospitals, /nodes, /roads already exist for staff (resource and map routes)
  resource('/units', { create: (u, b) => admin.createUnit(u, b), update: (u, id, b) => admin.updateUnit(u, id, b) });
  resource('/hospitals', { create: (u, b) => admin.createHospital(u, b), update: (u, id, b) => admin.updateHospital(u, id, b) });
  resource('/nodes', { create: (u, b) => admin.createNode(u, b), update: (u, id, b) => admin.updateNode(u, id, b) });
  resource('/roads', { create: (u, b) => admin.createRoad(u, b), update: (u, id, b) => admin.updateRoad(u, id, b) });

  // UC-10: read-only audit log with filters, plus CSV export
  router.get('/events', ...adminOnly, (req, res) => {
    res.json({ events: admin.searchEvents(req.query) });
  });

  router.get('/events/export.csv', ...adminOnly, (req, res) => {
    const events = admin.searchEvents({ limit: 5000, ...req.query });
    const header = ['id', 'timestamp', 'eventType', 'actor', 'incidentId', 'oldValue', 'newValue'];
    const lines = [header.join(','), ...events.map((e) => header.map((key) => csvCell(e[key])).join(','))];
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="rescuelink-audit-log.csv"');
    res.send(lines.join('\r\n'));
  });

  return router;
}

// Quotes a value for CSV and stops spreadsheet formula injection.
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

module.exports = { adminRoutes, csvCell };
