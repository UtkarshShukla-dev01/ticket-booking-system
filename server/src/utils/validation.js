'use strict';

const { HttpError } = require('./httpError');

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

module.exports = { parsePositiveInteger, parseLimit };
