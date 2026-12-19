'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');

const { HttpError } = require('../utils/httpError');
const { parseRegisterInput, parseLoginInput } = require('../utils/validation');
const { signAuthToken } = require('../utils/authTokens');
const { createRequireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');

/**
 * Auth routes (Phase 2):
 *   POST /api/auth/register
 *   POST /api/auth/login
 *   GET  /api/auth/me          (protected)
 *
 * Passwords are never stored or returned. We store a bcrypt hash:
 * a one-way, salted, deliberately slow hash. Login re-hashes the
 * submitted password and compares — the server never needs (and
 * never has) the original password.
 *
 * bcryptjs is the pure-JavaScript implementation: no native build
 * step, so it installs and deploys anywhere Node runs. The cost
 * factor (12) controls how slow each hash is; slower = harder for
 * an attacker to brute-force if the database ever leaks.
 */

// Compared against when the login email does not exist, so unknown
// emails take about as long as wrong passwords and response timing
// does not reveal which emails are registered.
const DUMMY_PASSWORD_HASH =
  '$2b$12$FH88QNYTg56bIHkjizNczuY6N/63G83Agru6Km7083ksvhVp5IsTy';

function createAuthRouter(userRepository, { jwtSecret, jwtExpiresIn, bcryptRounds = 12 }) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ jwtSecret });

  function authResponse(res, status, user) {
    const token = signAuthToken(user, { secret: jwtSecret, expiresIn: jwtExpiresIn });
    res.status(status).json({ data: { user, token } });
  }

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const { name, email, password } = parseRegisterInput(req.body);
      const passwordHash = await bcrypt.hash(password, bcryptRounds);

      let user;
      try {
        user = await userRepository.createUser({ name, email, passwordHash });
      } catch (err) {
        // PostgreSQL unique_violation: email already registered.
        if (err && err.code === '23505') {
          throw new HttpError(409, 'An account with this email already exists');
        }
        throw err;
      }

      authResponse(res, 201, user);
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const { email, password } = parseLoginInput(req.body);
      const record = await userRepository.findAuthRecordByEmail(email);

      const passwordMatches = await bcrypt.compare(
        password,
        record ? record.passwordHash : DUMMY_PASSWORD_HASH
      );

      // One generic error for unknown email AND wrong password, so
      // the response never reveals whether an account exists.
      if (!record || !passwordMatches) {
        throw new HttpError(401, 'Invalid email or password');
      }

      const { passwordHash, ...user } = record;
      authResponse(res, 200, user);
    })
  );

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = await userRepository.findPublicUserById(req.user.id);
      if (!user) throw new HttpError(401, 'Invalid or expired token');
      res.json({ data: { user } });
    })
  );

  return router;
}

module.exports = { createAuthRouter };
