'use strict';

/**
 * Count available vs booked seats for the seat-map response summary.
 * Pure function: easy to unit test without a database.
 */
function summarizeSeats(seats) {
  const booked = seats.filter((seat) => seat.status === 'booked').length;
  return {
    total: seats.length,
    available: seats.length - booked,
    booked,
  };
}

module.exports = { summarizeSeats };
