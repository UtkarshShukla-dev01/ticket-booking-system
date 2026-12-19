'use strict';

/**
 * An error that is safe to show to API clients.
 * `status` is the HTTP status code, `message` is human-readable.
 */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

module.exports = { HttpError };
