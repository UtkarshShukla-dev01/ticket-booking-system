'use strict';

const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { createApp } = require('./app');
const { createPool } = require('./db/pool');
const { shouldRunDbSetup, runDbSetup } = require('./db/setup');
const { createCatalogRepository } = require('./repositories/catalogRepository');
const { createUserRepository } = require('./repositories/userRepository');
const { createBookingRepository } = require('./repositories/bookingRepository');

const port = Number(process.env.PORT) || 4000;

const pool = createPool();
const repository = createCatalogRepository(pool);
const userRepository = createUserRepository(pool);
const bookingRepository = createBookingRepository(pool);
const app = createApp({ repository, userRepository, bookingRepository });

let server;

async function start() {
  // Production (Render free tier, no shell): RUN_DB_SETUP=true makes
  // the server create tables + seed demo data itself before
  // listening. Schema/seed are idempotent, so restarts are safe.
  // If setup fails we exit loudly instead of serving a broken API.
  if (shouldRunDbSetup()) {
    console.log('RUN_DB_SETUP=true — applying schema + seed...');
    await runDbSetup(pool);
  }
  server = app.listen(port, () => {
    console.log(`Ticket booking API listening on http://localhost:${port}`);
    console.log(`Health check: http://localhost:${port}/health`);
  });
}

start().catch(async (err) => {
  console.error(`Failed to start: ${err.message}`);
  await pool.end().catch(() => {});
  process.exit(1);
});

// Close the HTTP server and DB pool cleanly on Ctrl+C / platform shutdown.
async function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
  if (!server) {
    await pool.end();
    process.exit(0);
    return;
  }
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
