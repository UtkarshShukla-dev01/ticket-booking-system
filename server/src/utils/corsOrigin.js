'use strict';

// Origins always allowed: local Vite dev server.
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/**
 * Resolve the CORS allow-list.
 *
 * Priority: explicit argument > CLIENT_ORIGIN > CORS_ORIGIN (legacy name).
 * Values may be comma-separated, e.g.
 *   CLIENT_ORIGIN=https://cinebook.vercel.app,https://www.example.com
 * Local dev origins are always included so `npm run dev` keeps working
 * even when a production origin is configured. With nothing configured,
 * only the dev origins are allowed (no reflect-any-origin default).
 */
function resolveCorsOrigins(explicit, env = process.env) {
  const raw = explicit || env.CLIENT_ORIGIN || env.CORS_ORIGIN || '';
  const configured = String(raw)
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return [...new Set([...configured, ...DEV_ORIGINS])];
}

module.exports = { resolveCorsOrigins, DEV_ORIGINS };
