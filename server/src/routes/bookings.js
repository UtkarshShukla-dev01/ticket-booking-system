'use strict';

const express = require('express');

const { HttpError } = require('../utils/httpError');
const {
  parsePositiveInteger,
  parseLimit,
  parseCreateBookingInput,
} = require('../utils/validation');
const { createRequireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');

/**
 * Booking routes (Phase 3) — all protected by requireAuth:
 *   POST /api/bookings              create a pending hold
 *   GET  /api/bookings              my bookings, newest first
 *   GET  /api/bookings/:id          one of my bookings
 *   POST /api/bookings/:id/confirm  confirm a pending hold
 *   POST /api/bookings/:id/cancel   cancel and free the seats
 *
 * The user id always comes from the verified JWT (req.user), never
 * from the request body, so nobody can book or read bookings as
 * someone else. Prices are computed in the repository from the
 * show/seat data; the client sends only showId + seatIds.
 *
 * Confirming currently simulates a successful payment — real
 * payment integration (Phase 5) will gate confirmation on the
 * payment result.
 */
function createBookingsRouter(bookingRepository, { jwtSecret, holdMinutes }) {
  const router = express.Router();
  const requireAuth = createRequireAuth({ jwtSecret });

  router.use(requireAuth);

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const { showId, seatIds } = parseCreateBookingInput(req.body);
      const booking = await bookingRepository.createBooking({
        userId: req.user.id,
        showId,
        seatIds,
        holdMinutes,
      });
      res.status(201).json({ data: booking });
    })
  );

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const limit = parseLimit(req.query.limit);
      const bookings = await bookingRepository.listBookingsForUser(
        req.user.id,
        { limit }
      );
      res.json({ data: bookings, meta: { count: bookings.length } });
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const bookingId = parsePositiveInteger(req.params.id, 'id');
      const booking = await bookingRepository.getBookingForUser(
        bookingId,
        req.user.id
      );
      // Another user's booking also lands here: 404 either way, so
      // the API never reveals that someone else's booking exists.
      if (!booking) throw new HttpError(404, `Booking ${bookingId} not found`);
      res.json({ data: booking });
    })
  );

  router.post(
    '/:id/confirm',
    asyncHandler(async (req, res) => {
      const bookingId = parsePositiveInteger(req.params.id, 'id');
      const booking = await bookingRepository.confirmBooking(
        bookingId,
        req.user.id
      );
      res.json({ data: booking });
    })
  );

  router.post(
    '/:id/cancel',
    asyncHandler(async (req, res) => {
      const bookingId = parsePositiveInteger(req.params.id, 'id');
      const booking = await bookingRepository.cancelBooking(
        bookingId,
        req.user.id
      );
      res.json({ data: booking });
    })
  );

  return router;
}

module.exports = { createBookingsRouter };
