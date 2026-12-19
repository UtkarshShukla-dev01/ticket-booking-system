'use strict';

const jwt = require('jsonwebtoken');

/**
 * JWT helpers.
 *
 * A JWT is a signed token: the server signs a small payload with a
 * secret, the client sends it back on later requests, and the server
 * verifies the signature instead of looking up a session. Anyone can
 * READ the payload (it is only base64-encoded), so it must never
 * contain secrets — we keep it minimal: subject (user id) + role.
 * The signature is what stops clients from tampering with it.
 */

const DEV_FALLBACK_SECRET = 'dev-only-insecure-secret-do-not-use-in-production';
const PLACEHOLDER_PREFIX = 'change-me';

/**
 * Resolve the signing secret.
 *
 * In production a missing, placeholder, or too-short secret is a
 * fatal config error — signing tokens with a guessable secret would
 * let anyone forge an admin token. In local dev/tests we fall back
 * to a clearly-labelled insecure secret so the app still runs.
 */
function resolveJwtSecret(explicitSecret) {
  const secret = explicitSecret || process.env.JWT_SECRET;
  const isWeak =
    !secret || secret.startsWith(PLACEHOLDER_PREFIX) || secret.length < 32;

  if (isWeak) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'JWT_SECRET must be set to a long random value in production ' +
          '(see server/.env.example).'
      );
    }
    if (!secret) return DEV_FALLBACK_SECRET;
  }
  return secret;
}

function resolveJwtExpiresIn(explicitExpiresIn) {
  return explicitExpiresIn || process.env.JWT_EXPIRES_IN || '7d';
}

function signAuthToken(user, { secret, expiresIn }) {
  return jwt.sign({ role: user.role }, secret, {
    subject: String(user.id),
    expiresIn,
  });
}

/**
 * Verify a token and return { id, role }.
 * Throws (jsonwebtoken errors) on invalid/expired tokens — callers
 * turn that into a 401.
 */
function verifyAuthToken(token, secret) {
  const payload = jwt.verify(token, secret);
  const id = Number(payload.sub);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Token subject is not a valid user id');
  }
  return { id, role: payload.role };
}

module.exports = {
  resolveJwtSecret,
  resolveJwtExpiresIn,
  signAuthToken,
  verifyAuthToken,
};
