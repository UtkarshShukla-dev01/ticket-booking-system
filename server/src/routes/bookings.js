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
 * Booking routes — all protected by requireAuth:
 *   POST /api/bookings                       create a pending hold
 *   GET  /api/bookings                       my bookings, newest first
 *   GET  /api/bookings/:id                   one of my bookings
 *   POST /api/bookings/:id/payment/order     start payment (Phase 5)
 *   POST /api/bookings/:id/payment/verify    verify Razorpay payment
 *   POST /api/bookings/:id/confirm           simulated confirm only
 *   POST /api/bookings/:id/cancel            cancel and free the seats
 *
 * The user id always comes from the verified JWT (req.user), never
 * from the request body, so nobody can book or read bookings as
 * someone else. Prices are computed in the repository from the
 * show/seat data; the client sends only showId + seatIds.
 *
 * Payments (Phase 5): when Razorpay keys are configured, a booking
 * confirms only via a signature-verified payment (or the webhook);
 * /confirm then refuses with 402. With no keys configured, the
 * provider is 'simulated' and /confirm records a simulated payment
 * — the public demo keeps working with no payment setup.
 */
function createBookingsRouter(
  bookingRepository,
  { jwtSecret, holdMinutes, paymentService }
) {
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
    '/:id/payment/order',
    asyncHandler(async (req, res) => {
      const bookingId = parsePositiveInteger(req.params.id, 'id');
      if (!paymentService) {
        throw new HttpError(501, 'Payments are not available');
      }
      const order = await paymentService.createPaymentOrder(
        bookingId,
        req.user.id
      );
      res.json({ data: order });
    })
  );

  router.post(
    '/:id/payment/verify',
    asyncHandler(async (req, res) => {
      const bookingId = parsePositiveInteger(req.params.id, 'id');
      if (!paymentService) {
        throw new HttpError(501, 'Payments are not available');
      }
      const booking = await paymentService.verifyPayment(
        bookingId,
        req.user.id,
        req.body || {}
      );
      res.json({ data: booking });
    })
  );

  router.post(
    '/:id/confirm',
    asyncHandler(async (req, res) => {
      const bookingId = parsePositiveInteger(req.params.id, 'id');
      // With a payment service wired in, /confirm is the simulated
      // provider's path and refuses (402) when Razorpay is
      // configured. Without one (older tests), keep the legacy
      // repository confirm.
      const booking = paymentService
        ? await paymentService.confirmSimulated(bookingId, req.user.id)
        : await bookingRepository.confirmBooking(bookingId, req.user.id);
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
