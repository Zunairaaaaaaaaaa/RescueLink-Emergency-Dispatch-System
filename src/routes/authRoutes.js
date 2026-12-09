const express = require('express');
const AuthController = require('../controllers/AuthController');

function authRoutes({ services, requireAuth }) {
  const router = express.Router();
  const controller = new AuthController(services.auth);

  router.post('/signup', controller.signup);
  router.post('/login', controller.login);
  router.get('/me', requireAuth, controller.me);

  return router;
}

module.exports = authRoutes;
