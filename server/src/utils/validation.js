'use strict';

const { HttpError } = require('./httpError');
const { MAX_SEATS_PER_BOOKING } = require('./bookingRules');

/**
 * Parse a route/query value that must be a positive integer id.
 * Returns the number, or throws a 400 HttpError.
 */
function parsePositiveInteger(value, fieldName) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new HttpError(400, `${fieldName} must be a positive integer`);
  }
  return Number(value);
}

/**
 * Parse an optional ?limit= query parameter.
 * Defaults to 50 and is capped at 100 so one request cannot
 * ask the database for an unbounded result set.
 */
function parseLimit(value) {
  if (value === undefined) return 50;
  const limit = parsePositiveInteger(value, 'limit');
  return Math.min(limit, 100);
}

/** Trim + lowercase so " User@Example.com " and "user@example.com" match. */
function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validate a register request body. Returns cleaned
 * { name, email, password } or throws a 400 HttpError.
 */
function parseRegisterInput(body) {
  const { name, email, password } = body || {};

  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
    throw new HttpError(400, 'Name must be between 2 and 80 characters');
  }

  const normalizedEmail = normalizeEmail(email);
  if (!EMAIL_PATTERN.test(normalizedEmail) || normalizedEmail.length > 254) {
    throw new HttpError(400, 'A valid email is required');
  }

  // bcrypt only uses the first 72 bytes of a password, so reject
  // longer ones instead of silently ignoring the extra characters.
  if (
    typeof password !== 'string' ||
    password.length < 8 ||
    Buffer.byteLength(password, 'utf8') > 72
  ) {
    throw new HttpError(400, 'Password must be at least 8 characters');
  }

  return { name: name.trim(), email: normalizedEmail, password };
}

/**
 * Validate a login request body. Deliberately loose about the
 * password (no length rule): a wrong password should get the same
 * generic 401 as an unknown email, not a validation hint.
 */
function parseLoginInput(body) {
  const { email, password } = body || {};
  const normalizedEmail = normalizeEmail(email);

  if (!EMAIL_PATTERN.test(normalizedEmail) || typeof password !== 'string' || !password) {
    throw new HttpError(400, 'Email and password are required');
  }
  return { email: normalizedEmail, password };
}

/**
 * Parse an id from a JSON body. Accepts a positive integer number
 * (what a JSON client normally sends) or a digit string.
 * Returns the number, or throws a 400 HttpError.
 */
function parseBodyPositiveInteger(value, fieldName) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string') {
    return parsePositiveInteger(value, fieldName);
  }
  throw new HttpError(400, `${fieldName} must be a positive integer`);
}

/**
 * Validate a create-booking body: { showId, seatIds }.
 * Rules: showId is a positive integer; seatIds is a non-empty array
 * of at most MAX_SEATS_PER_BOOKING positive integers with no
 * duplicates. Note there is deliberately no price/total field —
 * pricing is computed on the server, never trusted from the client.
 * Returns cleaned { showId, seatIds } or throws a 400 HttpError.
 */
function parseCreateBookingInput(body) {
  const { showId, seatIds } = body || {};

  const parsedShowId = parseBodyPositiveInteger(showId, 'showId');

  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    throw new HttpError(400, 'seatIds must be a non-empty array');
  }
  if (seatIds.length > MAX_SEATS_PER_BOOKING) {
    throw new HttpError(
      400,
      `A booking can include at most ${MAX_SEATS_PER_BOOKING} seats`
    );
  }

  const parsedSeatIds = seatIds.map((seatId) =>
    parseBodyPositiveInteger(seatId, 'seatIds')
  );

  if (new Set(parsedSeatIds).size !== parsedSeatIds.length) {
    throw new HttpError(400, 'seatIds must not contain duplicates');
  }

  return { showId: parsedShowId, seatIds: parsedSeatIds };
}

module.exports = {
  parsePositiveInteger,
  parseLimit,
  normalizeEmail,
  parseRegisterInput,
  parseLoginInput,
  parseBodyPositiveInteger,
  parseCreateBookingInput,
};
