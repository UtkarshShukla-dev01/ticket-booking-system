'use strict';

/**
 * Booking business rules shared by routes and repositories.
 * Keeping them in one small module makes them easy to unit test
 * and easy to explain: pricing and hold duration are server-side
 * decisions, never taken from the client.
 */

// One booking can hold at most this many seats. Stops a single
// request from locking up a whole screen.
const MAX_SEATS_PER_BOOKING = 10;

// Premium seats (back rows in the seed data) cost 1.5x the show's
// base price. Standard seats cost exactly the base price.
const PREMIUM_PRICE_MULTIPLIER = 1.5;

const DEFAULT_HOLD_MINUTES = 10;
const MAX_HOLD_MINUTES = 60;

/**
 * Price of one seat in integer minor units (paise).
 * The client only sends seat ids; the server computes every price
 * from the show's base price and the seat type, so a tampered
 * request cannot book seats for less than they cost.
 */
function priceForSeat(basePriceCents, seatType) {
  if (seatType === 'premium') {
    return Math.round(basePriceCents * PREMIUM_PRICE_MULTIPLIER);
  }
  return basePriceCents;
}

/**
 * How long a pending booking holds its seats before it expires.
 * Configurable via BOOKING_HOLD_MINUTES; invalid values fall back
 * to the default instead of crashing the server.
 */
function resolveBookingHoldMinutes(explicitMinutes) {
  const raw =
    explicitMinutes !== undefined
      ? explicitMinutes
      : process.env.BOOKING_HOLD_MINUTES;
  const minutes = Number(raw);
  if (!Number.isInteger(minutes) || minutes <= 0) {
    return DEFAULT_HOLD_MINUTES;
  }
  return Math.min(minutes, MAX_HOLD_MINUTES);
}

module.exports = {
  MAX_SEATS_PER_BOOKING,
  PREMIUM_PRICE_MULTIPLIER,
  DEFAULT_HOLD_MINUTES,
  priceForSeat,
  resolveBookingHoldMinutes,
};
