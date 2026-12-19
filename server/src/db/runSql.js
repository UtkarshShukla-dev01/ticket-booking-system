'use strict';

/**
 * Run one of the bundled SQL files against DATABASE_URL.
 *
 * Usage:
 *   npm run db:init   # create tables (schema.sql)
 *   npm run db:seed   # insert demo data (seed.sql)
 *   npm run db:setup  # schema + seed together (first deploy)
 *
 * This exists so local setup does not depend on having psql installed.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { createPool } = require('./pool');
const { runDbSetup } = require('./setup');

const FILES = {
  schema: 'schema.sql',
  seed: 'seed.sql',
};

async function main() {
  const which = process.argv[2];
  // `setup` runs schema then seed — used for the first production
  // deploy. Both files are idempotent, so re-running is safe and
  // re-seeding refreshes the demo shows to tomorrow's date.
  const fileNames =
    which === 'setup' ? [FILES.schema, FILES.seed] : [FILES[which]];
  if (fileNames.includes(undefined)) {
    console.error('Usage: node src/db/runSql.js <schema|seed|setup>');
    process.exitCode = 1;
    return;
  }

  const pool = createPool();
  try {
    if (which === 'setup') {
      await runDbSetup(pool);
    } else {
      for (const fileName of fileNames) {
        const sql = fs.readFileSync(path.join(__dirname, fileName), 'utf8');
        await pool.query(sql);
        console.log(`Applied ${fileName} successfully.`);
      }
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`Failed to run SQL: ${err.message}`);
  process.exitCode = 1;
});
