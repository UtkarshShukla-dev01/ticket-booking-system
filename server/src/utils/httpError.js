'use strict';

/**
 * An error that is safe to show to API clients.
 * `status` is the HTTP status code, `message` is human-readable.
 */
class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    // Optional machine-readable code (e.g. 'card_declined') so
    // clients can react without parsing the message.
    if (code) this.code = code;
  }
}

module.exports = { HttpError };
