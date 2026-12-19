'use strict';

/**
 * Run one of the bundled SQL files against DATABASE_URL.
 *
 * Usage:
 *   npm run db:init   # create tables (schema.sql)
 *   npm run db:seed   # insert demo data (seed.sql)
 *
 * This exists so local setup does not depend on having psql installed.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { createPool } = require('./pool');

const FILES = {
  schema: 'schema.sql',
  seed: 'seed.sql',
};

async function main() {
  const which = process.argv[2];
  const fileName = FILES[which];
  if (!fileName) {
    console.error('Usage: node src/db/runSql.js <schema|seed>');
    process.exitCode = 1;
    return;
  }

  const sql = fs.readFileSync(path.join(__dirname, fileName), 'utf8');
  const pool = createPool();
  try {
    await pool.query(sql);
    console.log(`Applied ${fileName} successfully.`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`Failed to run SQL: ${err.message}`);
  process.exitCode = 1;
});
