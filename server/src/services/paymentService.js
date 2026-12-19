'use strict';

/**
 * Payment orchestration (Phase 5): one service, two providers.
 *
 * - Razorpay (RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET configured):
 *   the server creates a Razorpay order for the booking total,
 *   the browser pays inside Razorpay Checkout, and the server
 *   verifies Razorpay's HMAC signature before confirming. A
 *   webhook settles the same payment independently, so a closed
 *   browser tab after paying still confirms the booking.
 * - Mock gateway (no keys configured): a built-in demo gateway
 *   page with deterministic test card/UPI outcomes (see
 *   payments/mockGateway.js). Orders, failed attempts and retries
 *   work exactly like a real gateway's test mode, with zero
 *   external accounts — this is how the public demo runs.
 *
 * Security rule that ties it together: the old free /confirm path
 * always refuses (402) — a booking can only be confirmed by a
 * successful payment, mock or Razorpay.
 * Amounts always come from the booking row on the server; the
 * client never sends a price anywhere in this flow.
 */

const crypto = require('node:crypto');

const { HttpError } = require('../utils/httpError');
const { evaluateMockPayment } = require('../payments/mockGateway');
const {
  verifyCheckoutSignature,
  verifyWebhookSignature,
  createRazorpayClient,
} = require('../payments/razorpay');

const CURRENCY = 'INR';

function requireString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, `${field} is required`);
  }
  return value.trim();
}

function createPaymentService({
  paymentRepository,
  razorpayConfig,
  razorpayClient,
} = {}) {
  if (!paymentRepository) {
    throw new Error('createPaymentService requires a paymentRepository');
  }
  const config = razorpayConfig || { configured: false };
  const provider = config.configured ? 'razorpay' : 'mock';
  const client =
    razorpayClient ||
    (config.configured
      ? createRazorpayClient({
          keyId: config.keyId,
          keySecret: config.keySecret,
        })
      : null);

  return {
    provider,
    isRazorpayConfigured: config.configured,

    /**
     * Start payment for a pending hold.
     * Razorpay: create (or reuse) an order and return everything
     * Checkout needs, including the public key id.
     * Mock: create (or reuse) a mock order for the gateway page.
     */
    async createPaymentOrder(bookingId, userId) {
      const booking = await paymentRepository.getPayableBooking(
        bookingId,
        userId
      );

      if (!config.configured) {
        const reusableMock = await paymentRepository.findReusableOrder(
          booking.id,
          'mock',
          booking.totalAmountCents
        );
        if (reusableMock) {
          return {
            provider: 'mock',
            bookingId: booking.id,
            orderId: reusableMock.orderId,
            amount: reusableMock.amountCents,
            currency: reusableMock.currency,
            expiresAt: booking.expiresAt,
          };
        }
        const orderId = `mock_order_${crypto.randomUUID()}`;
        await paymentRepository.recordOrder({
          bookingId: booking.id,
          provider: 'mock',
          orderId,
          amountCents: booking.totalAmountCents,
          currency: CURRENCY,
        });
        return {
          provider: 'mock',
          bookingId: booking.id,
          orderId,
          amount: booking.totalAmountCents,
          currency: CURRENCY,
          expiresAt: booking.expiresAt,
        };
      }

      const reusable = await paymentRepository.findReusableOrder(
        booking.id,
        'razorpay',
        booking.totalAmountCents
      );
      if (reusable) {
        return {
          provider: 'razorpay',
          bookingId: booking.id,
          orderId: reusable.orderId,
          amount: reusable.amountCents,
          currency: reusable.currency,
          keyId: config.keyId,
        };
      }

      const order = await client.createOrder({
        amountCents: booking.totalAmountCents,
        currency: CURRENCY,
        receipt: `booking_${booking.id}`,
        notes: { booking_id: String(booking.id) },
      });
      await paymentRepository.recordOrder({
        bookingId: booking.id,
        provider: 'razorpay',
        orderId: order.orderId,
        amountCents: order.amountCents,
        currency: order.currency,
      });

      return {
        provider: 'razorpay',
        bookingId: booking.id,
        orderId: order.orderId,
        amount: order.amountCents,
        currency: order.currency,
        keyId: config.keyId,
      };
    },

    /**
     * Verify a completed Razorpay Checkout payment and confirm the
     * booking. The signature check happens before any database
     * write; order/booking/amount matching happens inside the
     * repository transaction.
     */
    async verifyPayment(bookingId, userId, body = {}) {
      if (!config.configured) {
        throw new HttpError(
          409,
          'Razorpay payments are not configured on this server'
        );
      }
      const orderId = requireString(body.razorpay_order_id, 'razorpay_order_id');
      const paymentId = requireString(
        body.razorpay_payment_id,
        'razorpay_payment_id'
      );
      const signature = requireString(body.razorpay_signature, 'razorpay_signature');

      const valid = verifyCheckoutSignature({
        orderId,
        paymentId,
        signature,
        keySecret: config.keySecret,
      });
      if (!valid) {
        throw new HttpError(400, 'Payment signature verification failed');
      }

      return paymentRepository.completeVerifiedPayment({
        bookingId,
        userId,
        provider: 'razorpay',
        orderId,
        paymentId,
      });
    },

    /**
     * Mock gateway payment attempt. Instrument validation and the
     * deterministic outcome are decided in payments/mockGateway.js;
     * the repository records the attempt (method + card last4 only)
     * and confirms atomically on success. A declined attempt is a
     * 402 with a machine-readable code; the booking stays pending
     * and the client creates a fresh order to retry.
     */
    async payMock(bookingId, userId, body = {}) {
      if (config.configured) {
        throw new HttpError(
          409,
          'Mock payments are disabled when Razorpay is configured'
        );
      }
      const orderId = requireString(body.orderId, 'orderId');
      const { method, cardLast4, outcome } = evaluateMockPayment(body);
      const result = await paymentRepository.attemptMockPayment({
        bookingId,
        userId,
        orderId,
        method,
        cardLast4,
        outcome,
      });
      if (result.outcome === 'failed') {
        throw new HttpError(402, result.message, result.reason);
      }
      return result.booking;
    },

    /**
     * The /confirm endpoint's behaviour: always refuse. Bookings
     * confirm only through a successful payment (mock gateway or
     * signature-verified Razorpay) — never for free.
     */
    async confirmSimulated() {
      throw new HttpError(
        402,
        'Payment is required to confirm this booking',
        'payment_required'
      );
    },

    /**
     * Razorpay webhook: payment.captured / order.paid settle the
     * payment + booking; payment.failed marks the order failed.
     * Signature is verified over the raw body. Events we cannot
     * act on still return normally so the route answers 200 and
     * Razorpay does not keep retrying them.
     */
    async handleWebhook(rawBody, signature) {
      if (!config.webhookSecret) {
        throw new HttpError(503, 'Payment webhooks are not configured');
      }
      const valid = verifyWebhookSignature({
        rawBody,
        signature,
        webhookSecret: config.webhookSecret,
      });
      if (!valid) {
        throw new HttpError(400, 'Webhook signature verification failed');
      }

      let event;
      try {
        event = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new HttpError(400, 'Webhook body is not valid JSON');
      }

      const paymentEntity =
        event.payload && event.payload.payment
          ? event.payload.payment.entity
          : null;

      if (
        (event.event === 'payment.captured' || event.event === 'order.paid') &&
        paymentEntity
      ) {
        const result = await paymentRepository.completeWebhookPayment({
          provider: 'razorpay',
          orderId: paymentEntity.order_id,
          paymentId: paymentEntity.id,
          amountCents: paymentEntity.amount,
          currency: paymentEntity.currency,
        });
        return { received: true, ...result };
      }

      if (event.event === 'payment.failed' && paymentEntity) {
        const result = await paymentRepository.markPaymentFailed({
          provider: 'razorpay',
          orderId: paymentEntity.order_id,
          paymentId: paymentEntity.id,
        });
        return { received: true, ...result };
      }

      return { received: true, handled: false, reason: 'ignored-event' };
    },
  };
}

module.exports = { createPaymentService };
