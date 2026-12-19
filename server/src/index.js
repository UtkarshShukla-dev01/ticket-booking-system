'use strict';

const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { createApp } = require('./app');
const { createPool } = require('./db/pool');
const { createCatalogRepository } = require('./repositories/catalogRepository');
const { createUserRepository } = require('./repositories/userRepository');
const { createBookingRepository } = require('./repositories/bookingRepository');

const port = Number(process.env.PORT) || 4000;

const pool = createPool();
const repository = createCatalogRepository(pool);
const userRepository = createUserRepository(pool);
const bookingRepository = createBookingRepository(pool);
const app = createApp({ repository, userRepository, bookingRepository });

const server = app.listen(port, () => {
  console.log(`Ticket booking API listening on http://localhost:${port}`);
  console.log(`Health check: http://localhost:${port}/health`);
});

// Close the HTTP server and DB pool cleanly on Ctrl+C / platform shutdown.
function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
