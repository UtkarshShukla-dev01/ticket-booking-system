'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parsePositiveInteger, parseLimit } = require('../src/utils/validation');
const { summarizeSeats } = require('../src/utils/seats');
const { HttpError } = require('../src/utils/httpError');

test('parsePositiveInteger accepts positive integer strings', () => {
  assert.equal(parsePositiveInteger('1', 'id'), 1);
  assert.equal(parsePositiveInteger('42', 'id'), 42);
});

test('parsePositiveInteger rejects zero, negatives, decimals and text', () => {
  for (const bad of ['0', '-3', '1.5', 'abc', '', '1e3', ' 7']) {
    assert.throws(
      () => parsePositiveInteger(bad, 'id'),
      (err) => err instanceof HttpError && err.status === 400,
      `expected 400 for ${JSON.stringify(bad)}`
    );
  }
});

test('parseLimit defaults to 50 and caps at 100', () => {
  assert.equal(parseLimit(undefined), 50);
  assert.equal(parseLimit('10'), 10);
  assert.equal(parseLimit('1000'), 100);
});

test('summarizeSeats counts available and booked seats', () => {
  const seats = [
    { status: 'available' },
    { status: 'booked' },
    { status: 'available' },
  ];
  assert.deepEqual(summarizeSeats(seats), {
    total: 3,
    available: 2,
    booked: 1,
  });
  assert.deepEqual(summarizeSeats([]), { total: 0, available: 0, booked: 0 });
});
