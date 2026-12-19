'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { shouldRunDbSetup, runDbSetup } = require('../src/db/setup');

test('DB setup is off by default (local dev and tests unchanged)', () => {
  assert.equal(shouldRunDbSetup({}), false);
  assert.equal(shouldRunDbSetup({ RUN_DB_SETUP: '' }), false);
  assert.equal(shouldRunDbSetup({ RUN_DB_SETUP: 'false' }), false);
  assert.equal(shouldRunDbSetup({ RUN_DB_SETUP: '1' }), false);
});

test('DB setup runs only when RUN_DB_SETUP=true', () => {
  assert.equal(shouldRunDbSetup({ RUN_DB_SETUP: 'true' }), true);
  assert.equal(shouldRunDbSetup({ RUN_DB_SETUP: ' TRUE ' }), true);
});

test('runDbSetup applies schema then seed, in order', async () => {
  const applied = [];
  const pool = {
    query: async (sql) => {
      applied.push(sql);
    },
  };
  await runDbSetup(pool, (name) => `-- ${name}`);
  assert.deepEqual(applied, ['-- schema.sql', '-- seed.sql']);
});

test('runDbSetup propagates failures so startup can exit loudly', async () => {
  const pool = {
    query: async () => {
      throw new Error('connection refused');
    },
  };
  await assert.rejects(
    () => runDbSetup(pool, (name) => `-- ${name}`),
    /connection refused/
  );
});
