const AppError = require('../utils/AppError');
const { AuthService } = require('../services/AuthService');

// Reads "Authorization: Bearer <token>" and sets req.user.
function authenticate(authService) {
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) return next(AppError.unauthorized());
    try {
      req.user = authService.verifyToken(token);
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

// Allows only the listed roles (FR-1). Must run after authenticate.
function authorize(...roles) {
  return (req, res, next) => {
    try {
      AuthService.authorizeRole(req.user, roles);
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { authenticate, authorize };
