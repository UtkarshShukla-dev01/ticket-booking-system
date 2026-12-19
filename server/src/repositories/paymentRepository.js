'use strict';

/**
 * All SQL for payments (Phase 5). Parameterized queries only.
 *
 * The important guarantee: a payment row flipping to 'paid' and its
 * booking flipping to 'confirmed' happen in ONE transaction, with
 * the booking row locked (SELECT ... FOR UPDATE). So we can never
 * end up with a paid payment on an unconfirmed booking (or a
 * confirmed booking whose payment record is missing) because the
 * process died halfway — and the checkout-verify endpoint and the
 * webhook racing each other both see a consistent state and the
 * second one becomes an idempotent no-op.
 *
 * Ownership is enforced in SQL (WHERE user_id = $n) for the
 * user-facing paths, same as bookings: another user's booking
 * looks like it does not exist (404).
 */

const crypto = require('node:crypto');

const { HttpError } = require('../utils/httpError');
const { expireStaleHolds } = require('./expireHolds');
const { withTransaction, fetchOwnedBooking } = require('./bookingRepository');

const BOOKING_STATE_SELECT = `
  SELECT b.id,
         b.user_id,
         b.status,
         b.total_amount_cents,
         b.expires_at,
         (b.expires_at IS NOT NULL AND b.expires_at <= now())
           AS hold_expired,
         (sh.starts_at <= now()) AS show_started
    FROM bookings b
    JOIN shows sh ON sh.id = b.show_id
`;

function assertPayable(booking, bookingId) {
  if (!booking) {
    throw new HttpError(404, `Booking ${bookingId} not found`);
  }
  if (booking.status === 'confirmed') {
    throw new HttpError(409, 'This booking is already confirmed');
  }
  if (booking.status === 'cancelled') {
    throw new HttpError(409, 'This booking has been cancelled');
  }
  if (booking.status === 'expired' || booking.hold_expired) {
    throw new HttpError(
      410,
      'This booking hold has expired and its seats were released'
    );
  }
  if (booking.show_started) {
    throw new HttpError(409, 'This show has already started');
  }
}

function createPaymentRepository(pool) {
  /**
   * Shared tail of every "payment captured" path (checkout verify,
   * webhook): inside the caller's transaction, with booking and
   * payment rows already locked, mark the payment paid and confirm
   * the booking when it is still pending.
   *
   * Returns a marker object instead of throwing for the
   * paid-but-cannot-confirm cases, so the transaction COMMITS the
   * 'paid' record (money really was captured — that fact must not
   * roll back) and the caller decides the HTTP response.
   */
  async function settleCapturedPayment(client, booking, payment, paymentId) {
    if (payment.status === 'paid') {
      if (payment.provider_payment_id === paymentId) {
        return { outcome: 'already-settled' };
      }
      return { outcome: 'paid-with-different-payment' };
    }

    await client.query(
      `UPDATE payments
          SET status = 'paid', provider_payment_id = $2
        WHERE id = $1`,
      [payment.id, paymentId]
    );

    if (booking.status === 'pending') {
      // Note: we deliberately do not re-check expires_at here. A
      // still-'pending' booking still holds its seats (is_active),
      // even if the clock just passed the hold deadline while the
      // user was in the payment modal — confirming is safe and is
      // what the user paid for. If another request had swept the
      // hold to 'expired' and re-sold the seats, status would no
      // longer be 'pending' and we land in the branch below.
      await client.query(
        `UPDATE bookings
            SET status = 'confirmed', expires_at = NULL
          WHERE id = $1`,
        [booking.id]
      );
      return { outcome: 'confirmed' };
    }
    if (booking.status === 'confirmed') {
      return { outcome: 'already-settled' };
    }
    // Cancelled/expired after payment was captured: record the
    // payment as paid (done above) but do not resurrect the
    // booking — its seats may already belong to someone else.
    // A refund would be the next step (out of scope for test mode).
    return { outcome: 'paid-but-booking-not-confirmable' };
  }

  return {
    /**
     * Load a booking the user is about to pay for, enforcing that
     * it exists, is theirs, and is a live pending hold.
     * Throws 404/409/410 via assertPayable.
     */
    async getPayableBooking(bookingId, userId) {
      await expireStaleHolds(pool, { userId });
      const { rows } = await pool.query(
        `${BOOKING_STATE_SELECT} WHERE b.id = $1 AND b.user_id = $2`,
        [bookingId, userId]
      );
      const booking = rows[0] || null;
      assertPayable(booking, bookingId);
      return {
        id: Number(booking.id),
        totalAmountCents: booking.total_amount_cents,
        expiresAt: booking.expires_at,
      };
    },

    /**
     * Find a still-open payment order for this booking so repeated
     * "Pay" clicks (or a page refresh) reuse the same Razorpay
     * order instead of creating a pile of orphan orders.
     */
    async findReusableOrder(bookingId, provider, amountCents) {
      const { rows } = await pool.query(
        `SELECT id, provider_order_id, amount_cents, currency
           FROM payments
          WHERE booking_id = $1
            AND provider = $2
            AND status = 'created'
            AND provider_order_id IS NOT NULL
            AND amount_cents = $3
          ORDER BY id DESC
          LIMIT 1`,
        [bookingId, provider, amountCents]
      );
      return rows.length
        ? {
            paymentId: Number(rows[0].id),
            orderId: rows[0].provider_order_id,
            amountCents: rows[0].amount_cents,
            currency: rows[0].currency,
          }
        : null;
    },

    /** Persist a freshly created provider order for a booking. */
    async recordOrder({ bookingId, provider, orderId, amountCents, currency }) {
      const { rows } = await pool.query(
        `INSERT INTO payments
           (booking_id, provider, provider_order_id, amount_cents,
            currency, status)
         VALUES ($1, $2, $3, $4, $5, 'created')
         RETURNING id`,
        [bookingId, provider, orderId, amountCents, currency]
      );
      return Number(rows[0].id);
    },

    /**
     * Mock gateway attempt: settle one mock order with the outcome
     * decided by the gateway rules (payments/mockGateway.js).
     * Success marks the payment paid and confirms the booking in
     * the same transaction; failure marks only this payment row
     * failed (with reason + method + card last4 — never the full
     * card number) and leaves the booking pending so the user can
     * retry with a fresh order while the hold lasts.
     * Re-paying an already-paid order is idempotent; re-using a
     * failed order is a 409 (create a new order to retry).
     * Returns { outcome: 'paid', booking } or
     * { outcome: 'failed', reason, message } — failure is returned,
     * not thrown, so the failed-attempt record commits.
     */
    async attemptMockPayment({ bookingId, userId, orderId, method, cardLast4, outcome }) {
      await expireStaleHolds(pool, { userId });
      return withTransaction(pool, async (client) => {
        const bookingResult = await client.query(
          `${BOOKING_STATE_SELECT}
            WHERE b.id = $1 AND b.user_id = $2
            FOR UPDATE OF b`,
          [bookingId, userId]
        );
        const booking = bookingResult.rows[0] || null;
        if (!booking) {
          throw new HttpError(404, `Booking ${bookingId} not found`);
        }

        const paymentResult = await client.query(
          `SELECT id, booking_id, provider, provider_order_id,
                  provider_payment_id, amount_cents, currency, status
             FROM payments
            WHERE provider_order_id = $1
            FOR UPDATE`,
          [orderId]
        );
        const payment = paymentResult.rows[0] || null;
        if (
          !payment ||
          Number(payment.booking_id) !== Number(bookingId) ||
          payment.provider !== 'mock'
        ) {
          throw new HttpError(400, 'Payment order does not match this booking');
        }
        if (
          payment.amount_cents !== booking.total_amount_cents ||
          payment.currency !== 'INR'
        ) {
          throw new HttpError(400, 'Payment amount does not match the booking total');
        }
        if (payment.status === 'paid') {
          return {
            outcome: 'paid',
            booking: await fetchOwnedBooking(client, bookingId, userId),
          };
        }
        if (payment.status === 'failed') {
          throw new HttpError(
            409,
            'This payment attempt already failed. Start a new payment to retry.'
          );
        }
        // Live-hold checks (410 expired / 409 cancelled, confirmed,
        // show started) before recording the attempt.
        assertPayable(booking, bookingId);

        const paymentId = `mock_pay_${crypto.randomUUID()}`;
        if (outcome.status === 'failed') {
          await client.query(
            `UPDATE payments
                SET status = 'failed', provider_payment_id = $2,
                    method = $3, card_last4 = $4, failure_reason = $5
              WHERE id = $1`,
            [payment.id, paymentId, method, cardLast4, outcome.reason]
          );
          return { outcome: 'failed', reason: outcome.reason, message: outcome.message };
        }

        await client.query(
          `UPDATE payments
              SET status = 'paid', provider_payment_id = $2,
                  method = $3, card_last4 = $4, failure_reason = NULL
            WHERE id = $1`,
          [payment.id, paymentId, method, cardLast4]
        );
        await client.query(
          `UPDATE bookings
              SET status = 'confirmed', expires_at = NULL
            WHERE id = $1`,
          [bookingId]
        );
        return {
          outcome: 'paid',
          booking: await fetchOwnedBooking(client, bookingId, userId),
        };
      });
    },

    /**
     * Checkout-verify path: the signature has already been checked
     * by the service; here we check the order really belongs to
     * this booking/user and the amount matches the booking total,
     * then settle payment + booking in one transaction.
     * Idempotent when re-verified with the same payment id.
     */
    async completeVerifiedPayment({
      bookingId,
      userId,
      provider,
      orderId,
      paymentId,
    }) {
      const result = await withTransaction(pool, async (client) => {
        const bookingResult = await client.query(
          `${BOOKING_STATE_SELECT}
            WHERE b.id = $1 AND b.user_id = $2
            FOR UPDATE OF b`,
          [bookingId, userId]
        );
        const booking = bookingResult.rows[0] || null;
        if (!booking) {
          throw new HttpError(404, `Booking ${bookingId} not found`);
        }

        const paymentResult = await client.query(
          `SELECT id, booking_id, provider, provider_order_id,
                  provider_payment_id, amount_cents, currency, status
             FROM payments
            WHERE provider_order_id = $1
            FOR UPDATE`,
          [orderId]
        );
        const payment = paymentResult.rows[0] || null;
        if (
          !payment ||
          Number(payment.booking_id) !== Number(bookingId) ||
          payment.provider !== provider
        ) {
          throw new HttpError(
            400,
            'Payment order does not match this booking'
          );
        }
        if (
          payment.amount_cents !== booking.total_amount_cents ||
          payment.currency !== 'INR'
        ) {
          throw new HttpError(
            400,
            'Payment amount does not match the booking total'
          );
        }

        const settled = await settleCapturedPayment(
          client,
          booking,
          payment,
          paymentId
        );
        if (settled.outcome === 'paid-with-different-payment') {
          return { conflict: true };
        }
        if (settled.outcome === 'paid-but-booking-not-confirmable') {
          return { notConfirmable: true, status: booking.status };
        }
        return fetchOwnedBooking(client, bookingId, userId);
      });

      if (result && result.conflict) {
        throw new HttpError(
          409,
          'This booking was already paid with a different payment'
        );
      }
      if (result && result.notConfirmable) {
        throw new HttpError(
          410,
          'Payment was captured but this booking hold is no longer ' +
            'active, so it could not be confirmed. Please contact support.'
        );
      }
      return result;
    },

    /**
     * Webhook path (no user session — Razorpay calls us directly).
     * Looks the payment up by provider order id and settles it.
     * Unknown orders / amount mismatches are reported as ignored
     * rather than thrown, so the route can still answer 200 and
     * Razorpay stops retrying a webhook we cannot act on.
     */
    async completeWebhookPayment({
      provider,
      orderId,
      paymentId,
      amountCents,
      currency,
    }) {
      return withTransaction(pool, async (client) => {
        const paymentResult = await client.query(
          `SELECT id, booking_id, provider, provider_order_id,
                  provider_payment_id, amount_cents, currency, status
             FROM payments
            WHERE provider_order_id = $1 AND provider = $2
            FOR UPDATE`,
          [orderId, provider]
        );
        const payment = paymentResult.rows[0] || null;
        if (!payment) return { handled: false, reason: 'unknown-order' };
        if (
          amountCents !== undefined &&
          (payment.amount_cents !== amountCents ||
            (currency && payment.currency !== currency))
        ) {
          return { handled: false, reason: 'amount-mismatch' };
        }

        const bookingResult = await client.query(
          `${BOOKING_STATE_SELECT} WHERE b.id = $1 FOR UPDATE OF b`,
          [payment.booking_id]
        );
        const booking = bookingResult.rows[0];
        if (!booking) return { handled: false, reason: 'unknown-booking' };
        if (payment.amount_cents !== booking.total_amount_cents) {
          return { handled: false, reason: 'amount-mismatch' };
        }

        const settled = await settleCapturedPayment(
          client,
          booking,
          payment,
          paymentId
        );
        return { handled: true, outcome: settled.outcome };
      });
    },

    /** payment.failed webhook: mark a still-open order as failed. */
    async markPaymentFailed({ provider, orderId, paymentId }) {
      const { rowCount } = await pool.query(
        `UPDATE payments
            SET status = 'failed', provider_payment_id = $3
          WHERE provider_order_id = $1
            AND provider = $2
            AND status = 'created'`,
        [orderId, provider, paymentId || null]
      );
      return { handled: rowCount > 0 };
    },
  };
}

module.exports = { createPaymentRepository };
