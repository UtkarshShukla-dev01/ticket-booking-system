'use strict';

const { Pool } = require('pg');

/**
 * Create the PostgreSQL connection pool from DATABASE_URL.
 * A pool reuses a small set of connections instead of opening a new
 * connection for every request.
 */
function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. Copy server/.env.example to server/.env ' +
        'and start Postgres with `docker compose up -d` from the repo root.'
    );
  }

  return new Pool({
    connectionString,
    // Hosted Postgres providers usually require SSL; local Docker does not.
    ssl:
      process.env.PGSSLMODE === 'require'
        ? { rejectUnauthorized: false }
        : undefined,
  });
}

module.exports = { createPool };
