'use strict';

/**
 * Decide the pg `ssl` option for a connection string.
 *
 * Hosted Postgres (Render external URL, Neon, Supabase, ...) requires SSL
 * and usually advertises it via `sslmode=require` in the URL. Local Docker
 * Postgres has no SSL. Rules, in order:
 *   - PGSSLMODE=disable            -> no SSL (explicit opt-out)
 *   - PGSSLMODE=require/verify-*   -> SSL
 *   - sslmode=require/verify-* in DATABASE_URL -> SSL
 *   - otherwise                    -> no SSL (local dev default)
 *
 * rejectUnauthorized is false because hosted providers commonly use
 * certificates that Node cannot verify against its default CA bundle;
 * the connection is still encrypted. This matches Render/Neon guidance
 * for their connection strings.
 */
function resolveSslConfig(connectionString, env = process.env) {
  const mode = (env.PGSSLMODE || '').toLowerCase();
  if (mode === 'disable') return undefined;
  if (mode.startsWith('require') || mode.startsWith('verify')) {
    return { rejectUnauthorized: false };
  }
  if (connectionString && /[?&]sslmode=(require|verify-ca|verify-full)/i.test(connectionString)) {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

module.exports = { resolveSslConfig };
