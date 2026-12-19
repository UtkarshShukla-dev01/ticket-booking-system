'use strict';

const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { createApp } = require('./app');
const { createPool } = require('./db/pool');
const { shouldRunDbSetup, runDbSetup } = require('./db/setup');
const { createCatalogRepository } = require('./repositories/catalogRepository');
const { createUserRepository } = require('./repositories/userRepository');
const { createBookingRepository } = require('./repositories/bookingRepository');
const { createPaymentRepository } = require('./repositories/paymentRepository');
const { createPaymentService } = require('./services/paymentService');
const { resolveRazorpayConfig } = require('./payments/razorpay');

const port = Number(process.env.PORT) || 4000;

const pool = createPool();
const repository = createCatalogRepository(pool);
const userRepository = createUserRepository(pool);
const bookingRepository = createBookingRepository(pool);

// Payments: Razorpay when RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET are
// set (test keys are enough), otherwise the built-in mock gateway
// payments so the demo works with no payment setup. A half-set
// config throws here and fails startup loudly (see razorpay.js).
const razorpayConfig = resolveRazorpayConfig();
const paymentService = createPaymentService({
  paymentRepository: createPaymentRepository(pool),
  razorpayConfig,
});
console.log(
  razorpayConfig.configured
    ? 'Payments: Razorpay configured (test/live keys from env)'
    : 'Payments: mock gateway (set RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET for Razorpay)'
);

const app = createApp({
  repository,
  userRepository,
  bookingRepository,
  paymentService,
});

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
