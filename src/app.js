const express = require('express');
const path = require('path');
const { createContainer } = require('./container');
const { authenticate, authorize } = require('./middleware/auth');
const errorHandler = require('./middleware/errorHandler');
const authRoutes = require('./routes/authRoutes');
const incidentRoutes = require('./routes/incidentRoutes');
const mapRoutes = require('./routes/mapRoutes');
const queueRoutes = require('./routes/queueRoutes');
const resourceRoutes = require('./routes/resourceRoutes');
const assignmentRoutes = require('./routes/assignmentRoutes');
const { adminRoutes } = require('./routes/adminRoutes');
const publicRoutes = require('./routes/publicRoutes');

function createApp(container = createContainer()) {
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy, use the forwarded client address for rate limits
  if (container.config.trustProxy) app.set('trust proxy', 1);
  app.use(express.json({ limit: '20kb' }));

  // Basic hardening headers (NFR-9)
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    // Other sites (e.g. the OpenStreetMap tile servers, which require it) see only
    // our origin, never page paths
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/vendor/leaflet', express.static(path.join(path.dirname(require.resolve('leaflet')))));

  const requireAuth = authenticate(container.services.auth);
  const deps = { ...container, requireAuth };

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRoutes(deps));
  app.use('/api/public', publicRoutes(deps));
  app.use('/api/incidents', incidentRoutes(deps));
  app.use('/api/queue', queueRoutes(deps));
  app.use('/api/assignments', assignmentRoutes(deps));
  app.use('/api', mapRoutes(deps));
  app.use('/api', resourceRoutes(deps));
  app.use('/api', adminRoutes(deps));
  app.get('/api/stats', requireAuth, authorize('Dispatcher', 'Admin'), (req, res) => {
    res.json(container.services.stats.overview(req.query));
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
