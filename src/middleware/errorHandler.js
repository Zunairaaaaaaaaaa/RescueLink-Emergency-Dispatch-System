const AppError = require('../utils/AppError');

// FR-14: clear messages for expected errors; unexpected errors are logged
// server-side and never crash the app or leak details (UC-2 A3).
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    const body = { error: err.message };
    if (err.details) body.details = err.details;
    return res.status(err.status).json(body);
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Service temporarily unavailable' });
}

module.exports = errorHandler;
