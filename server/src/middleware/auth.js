'use strict';

const { HttpError } = require('../utils/httpError');
const { verifyAuthToken } = require('../utils/authTokens');

/**
 * requireAuth: only let the request through with a valid
 * "Authorization: Bearer <token>" header. On success the token's
 * user ({ id, role }) is attached as req.user for later handlers.
 * Missing, malformed, tampered, or expired tokens all get the
 * same generic 401.
 */
function createRequireAuth({ jwtSecret }) {
  return function requireAuth(req, res, next) {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');

    if (scheme !== 'Bearer' || !token) {
      return next(new HttpError(401, 'Authentication required'));
    }

    try {
      req.user = verifyAuthToken(token, jwtSecret);
    } catch {
      return next(new HttpError(401, 'Invalid or expired token'));
    }
    return next();
  };
}

/**
 * requireRole('admin'): run after requireAuth. Lets only users whose
 * token role is in the allowed list through; everyone else gets 403
 * (authenticated, but not allowed). Used by future admin routes.
 */
function requireRole(...allowedRoles) {
  return function checkRole(req, res, next) {
    if (!req.user) {
      return next(new HttpError(401, 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new HttpError(403, 'You do not have access to this resource'));
    }
    return next();
  };
}

module.exports = { createRequireAuth, requireRole };
