'use strict';

const { HttpError } = require('../utils/httpError');

/** Wrap an async route handler so rejections reach the error handler. */
function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function notFound(req, res) {
  res.status(404).json({
    error: { message: `Route not found: ${req.method} ${req.originalUrl}` },
  });
}

/**
 * Central error handler. Every error response has the same shape:
 *   { "error": { "message": "...", "code": "..." } } (code optional)
 * Known HttpErrors keep their status/message. Anything else is logged
 * server-side and returned as a generic 500 so internals never leak.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    const error = { message: err.message };
    if (err.code) error.code = err.code;
    return res.status(err.status).json({ error });
  }

  // Malformed JSON body from express.json()
  if (err.type === 'entity.parse.failed') {
    return res
      .status(400)
      .json({ error: { message: 'Request body is not valid JSON' } });
  }

  console.error(err);
  return res
    .status(500)
    .json({ error: { message: 'Internal server error' } });
}

module.exports = { asyncHandler, notFound, errorHandler };
