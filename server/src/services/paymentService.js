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
 * - Simulated (no keys configured): confirmation records a
 *   payment row with provider='simulated' and confirms, exactly
 *   like the pre-Phase-5 behaviour but now honestly labelled in
 *   the database, the API response and the UI. This keeps the
 *   public demo working with zero payment setup.
 *
 * Security rule that ties it together: when Razorpay IS
 * configured, the old free /confirm path refuses (402) — a
 * booking can then only be confirmed by a verified payment.
 * Amounts always come from the booking row on the server; the
 * client never sends a price anywhere in this flow.
 */

const { HttpError } = require('../utils/httpError');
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
  const provider = config.configured ? 'razorpay' : 'simulated';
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
     * Simulated: tell the client to use the simulated confirm.
     */
    async createPaymentOrder(bookingId, userId) {
      const booking = await paymentRepository.getPayableBooking(
        bookingId,
        userId
      );

      if (!config.configured) {
        return {
          provider: 'simulated',
          bookingId: booking.id,
          amount: booking.totalAmountCents,
          currency: CURRENCY,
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
     * The /confirm endpoint's behaviour: simulated confirmation,
     * available ONLY when no real payment provider is configured.
     */
    async confirmSimulated(bookingId, userId) {
      if (config.configured) {
        throw new HttpError(
          402,
          'Payment is required to confirm this booking'
        );
      }
      return paymentRepository.completeSimulatedPayment(bookingId, userId);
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
