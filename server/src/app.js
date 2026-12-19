'use strict';

const express = require('express');
const cors = require('cors');

const { createCatalogRouter } = require('./routes/catalog');
const { notFound, errorHandler } = require('./middleware/errorHandler');

/**
 * Build the Express app without starting a server.
 * Keeping app creation separate from listen() is what lets tests
 * import the app and run it on an ephemeral port.
 */
function createApp({ repository, corsOrigin } = {}) {
  if (!repository) {
    throw new Error('createApp requires a repository');
  }

  const app = express();

  app.use(cors({ origin: corsOrigin || process.env.CORS_ORIGIN || true }));
  app.use(express.json());

  // Liveness check: process is up. (Database readiness is exercised
  // by the /api routes; a failing DB surfaces there as a 500.)
  app.get('/health', (req, res) => {
    res.json({ data: { status: 'ok' } });
  });

  app.use('/api', createCatalogRouter(repository));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
