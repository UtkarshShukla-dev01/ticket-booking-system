'use strict';

const { Pool } = require('pg');
const { resolveSslConfig } = require('./sslConfig');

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
    // Hosted Postgres usually requires SSL (sslmode=require in the
    // URL or PGSSLMODE=require); local Docker does not. See sslConfig.js.
    ssl: resolveSslConfig(connectionString),
  });
}

module.exports = { createPool };
