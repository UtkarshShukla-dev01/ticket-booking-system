'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  parsePositiveInteger,
  parseLimit,
  parseCreateBookingInput,
} = require('../src/utils/validation');
const { summarizeSeats } = require('../src/utils/seats');
const {
  priceForSeat,
  resolveBookingHoldMinutes,
} = require('../src/utils/bookingRules');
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

test('parseCreateBookingInput accepts a valid body and cleans ids', () => {
  assert.deepEqual(
    parseCreateBookingInput({ showId: 1, seatIds: [41, '42'] }),
    { showId: 1, seatIds: [41, 42] }
  );
});

test('parseCreateBookingInput rejects bad bodies with 400', () => {
  const cases = [
    undefined,
    {},
    { showId: 1, seatIds: [] },
    { showId: 1, seatIds: [1, 1] },
    { showId: 1, seatIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
    { showId: 0, seatIds: [1] },
    { showId: 1, seatIds: [0] },
    { showId: 1, seatIds: [null] },
  ];
  for (const body of cases) {
    assert.throws(
      () => parseCreateBookingInput(body),
      (err) => err instanceof HttpError && err.status === 400,
      `expected 400 for ${JSON.stringify(body)}`
    );
  }
});

test('priceForSeat charges base price for standard and 1.5x for premium', () => {
  assert.equal(priceForSeat(25000, 'standard'), 25000);
  assert.equal(priceForSeat(25000, 'premium'), 37500);
  assert.equal(priceForSeat(9999, 'premium'), 14999); // rounded to paise
});

test('resolveBookingHoldMinutes defaults, validates and caps', () => {
  assert.equal(resolveBookingHoldMinutes(undefined), 10);
  assert.equal(resolveBookingHoldMinutes(15), 15);
  assert.equal(resolveBookingHoldMinutes('20'), 20);
  assert.equal(resolveBookingHoldMinutes(0), 10);
  assert.equal(resolveBookingHoldMinutes('abc'), 10);
  assert.equal(resolveBookingHoldMinutes(500), 60);
});
