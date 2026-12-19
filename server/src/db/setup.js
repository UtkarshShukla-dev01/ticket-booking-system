'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Optional database setup on server startup.
 *
 * Render's free tier has no shell, so production cannot run
 * `npm run db:setup` by hand. When RUN_DB_SETUP=true the server
 * applies schema.sql + seed.sql itself before it starts listening.
 * Both files are idempotent (CREATE ... IF NOT EXISTS, INSERT ...
 * ON CONFLICT DO NOTHING) and neither deletes data, so running
 * them on every restart is safe: existing users/bookings survive,
 * and the seed simply adds tomorrow's demo shows. The only row it
 * overwrites is the documented demo account (demo@example.com),
 * whose password is reset to the published demo password.
 *
 * Default is off so local dev and tests never touch a database
 * implicitly.
 */
function shouldRunDbSetup(env = process.env) {
  return String(env.RUN_DB_SETUP || '').trim().toLowerCase() === 'true';
}

const SETUP_FILES = ['schema.sql', 'seed.sql'];

async function runDbSetup(pool, readFile = (name) =>
  fs.readFileSync(path.join(__dirname, name), 'utf8')) {
  for (const fileName of SETUP_FILES) {
    await pool.query(readFile(fileName));
    console.log(`DB setup: applied ${fileName}.`);
  }
}

module.exports = { shouldRunDbSetup, runDbSetup, SETUP_FILES };
