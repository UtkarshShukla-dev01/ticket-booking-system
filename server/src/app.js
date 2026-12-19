'use strict';

const express = require('express');
const cors = require('cors');

const { createCatalogRouter } = require('./routes/catalog');
const { createAuthRouter } = require('./routes/auth');
const { createBookingsRouter } = require('./routes/bookings');
const { createPaymentsWebhookRouter } = require('./routes/payments');
const { resolveJwtSecret, resolveJwtExpiresIn } = require('./utils/authTokens');
const { resolveBookingHoldMinutes } = require('./utils/bookingRules');
const { resolveCorsOrigins } = require('./utils/corsOrigin');
const { notFound, errorHandler } = require('./middleware/errorHandler');

/**
 * Build the Express app without starting a server.
 * Keeping app creation separate from listen() is what lets tests
 * import the app and run it on an ephemeral port.
 */
function createApp({
  repository,
  userRepository,
  bookingRepository,
  paymentService,
  corsOrigin,
  jwtSecret,
  jwtExpiresIn,
  bcryptRounds,
  bookingHoldMinutes,
} = {}) {
  if (!repository) {
    throw new Error('createApp requires a repository');
  }

  const app = express();

  app.use(cors({ origin: resolveCorsOrigins(corsOrigin) }));

  // Razorpay webhook first, with raw-body parsing for that route
  // only: its HMAC signature is computed over the exact bytes sent,
  // so it must run before express.json() consumes/re-serializes it.
  app.use('/api/payments', createPaymentsWebhookRouter(paymentService));

  app.use(express.json());

  // Liveness check: process is up. (Database readiness is exercised
  // by the /api routes; a failing DB surfaces there as a 500.)
  app.get('/health', (req, res) => {
    res.json({ data: { status: 'ok' } });
  });

  app.use('/api', createCatalogRouter(repository));

  // Auth routes are mounted when a user repository is provided
  // (always in index.js; tests inject a stub). Resolving the secret
  // here means a weak/missing JWT_SECRET fails fast at startup in
  // production instead of on the first login attempt.
  if (userRepository || bookingRepository) {
    const resolvedJwtSecret = resolveJwtSecret(jwtSecret);

    if (userRepository) {
      app.use(
        '/api/auth',
        createAuthRouter(userRepository, {
          jwtSecret: resolvedJwtSecret,
          jwtExpiresIn: resolveJwtExpiresIn(jwtExpiresIn),
          bcryptRounds,
        })
      );
    }

    // Booking routes are all protected; they share the same JWT
    // secret as auth so a login token works for both.
    if (bookingRepository) {
      app.use(
        '/api/bookings',
        createBookingsRouter(bookingRepository, {
          jwtSecret: resolvedJwtSecret,
          holdMinutes: resolveBookingHoldMinutes(bookingHoldMinutes),
          paymentService,
        })
      );
    }
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
