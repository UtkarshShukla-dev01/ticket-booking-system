'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { resolveCorsOrigins } = require('../src/utils/corsOrigin');
const { resolveSslConfig } = require('../src/db/sslConfig');

test('CORS defaults to local dev origins only', () => {
  assert.deepEqual(resolveCorsOrigins(undefined, {}), [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
});

test('CORS includes CLIENT_ORIGIN plus dev origins, trims trailing slash', () => {
  const origins = resolveCorsOrigins(undefined, {
    CLIENT_ORIGIN: 'https://cinebook.vercel.app/',
  });
  assert.ok(origins.includes('https://cinebook.vercel.app'));
  assert.ok(origins.includes('http://localhost:5173'));
});

test('CORS supports comma-separated origins and legacy CORS_ORIGIN', () => {
  const origins = resolveCorsOrigins(undefined, {
    CORS_ORIGIN: 'https://a.example.com, https://b.example.com',
  });
  assert.ok(origins.includes('https://a.example.com'));
  assert.ok(origins.includes('https://b.example.com'));
});

test('explicit corsOrigin argument wins over env', () => {
  const origins = resolveCorsOrigins('https://explicit.example.com', {
    CLIENT_ORIGIN: 'https://env.example.com',
  });
  assert.ok(origins.includes('https://explicit.example.com'));
  assert.ok(!origins.includes('https://env.example.com'));
});

test('SSL off for local DATABASE_URL without sslmode', () => {
  assert.equal(
    resolveSslConfig('postgres://u:p@localhost:5432/db', {}),
    undefined
  );
});

test('SSL on when DATABASE_URL has sslmode=require', () => {
  assert.deepEqual(
    resolveSslConfig('postgres://u:p@host/db?sslmode=require', {}),
    { rejectUnauthorized: false }
  );
});

test('SSL on when PGSSLMODE=require, off when PGSSLMODE=disable', () => {
  assert.deepEqual(resolveSslConfig('postgres://u:p@host/db', { PGSSLMODE: 'require' }), {
    rejectUnauthorized: false,
  });
  assert.equal(
    resolveSslConfig('postgres://u:p@host/db?sslmode=require', { PGSSLMODE: 'disable' }),
    undefined
  );
});
