const express = require('express');
const path = require('path');
const { createContainer } = require('./container');
const { authenticate } = require('./middleware/auth');
const errorHandler = require('./middleware/errorHandler');
const authRoutes = require('./routes/authRoutes');
const incidentRoutes = require('./routes/incidentRoutes');
const mapRoutes = require('./routes/mapRoutes');

function createApp(container = createContainer()) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));

  // Basic hardening headers (NFR-9)
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'same-origin');
    next();
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/vendor/leaflet', express.static(path.join(path.dirname(require.resolve('leaflet')))));

  const requireAuth = authenticate(container.services.auth);
  const deps = { ...container, requireAuth };

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRoutes(deps));
  app.use('/api/incidents', incidentRoutes(deps));
  app.use('/api', mapRoutes(deps));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
