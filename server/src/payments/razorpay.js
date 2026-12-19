'use strict';

/**
 * Razorpay integration primitives (Phase 5, test mode).
 *
 * We talk to Razorpay's REST API with the built-in fetch instead of
 * installing the official SDK: order creation is a single POST, and
 * signature verification is plain HMAC-SHA256 from node:crypto. One
 * less dependency, and every step is visible/explainable. fetch and
 * the base URL are injectable so tests can mock Razorpay without
 * network access or real keys.
 *
 * Secrets (key secret, webhook secret) live only in server env vars.
 * The key ID is public by design — the browser needs it to open
 * Razorpay Checkout — so the API may return it to the client.
 */

const crypto = require('node:crypto');

const { HttpError } = require('../utils/httpError');

const DEFAULT_BASE_URL = 'https://api.razorpay.com/v1';

/**
 * Read Razorpay config from env. Payments are "configured" only when
 * BOTH key id and key secret are present. Exactly one of them set is
 * almost certainly a setup mistake, so fail fast at startup instead
 * of silently falling back to simulated (free) confirmation while
 * the operator believes real payments are on.
 */
function resolveRazorpayConfig(env = process.env) {
  const keyId = (env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (Boolean(keyId) !== Boolean(keySecret)) {
    throw new Error(
      'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set together ' +
        '(or both left unset for simulated payments)'
    );
  }

  return {
    keyId: keyId || null,
    keySecret: keySecret || null,
    webhookSecret: webhookSecret || null,
    configured: Boolean(keyId && keySecret),
  };
}

/** Constant-time hex signature comparison (length-checked first). */
function signaturesMatch(expectedHex, actualHex) {
  if (typeof actualHex !== 'string' || !actualHex) return false;
  const expected = Buffer.from(expectedHex, 'utf8');
  const actual = Buffer.from(actualHex, 'utf8');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

/**
 * Verify the signature Razorpay Checkout hands back to the browser:
 * HMAC-SHA256(order_id + "|" + payment_id, key_secret) as hex.
 * This is what stops a client from claiming "I paid" without paying:
 * only Razorpay (and we, with the secret) can produce the signature.
 */
function verifyCheckoutSignature({ orderId, paymentId, signature, keySecret }) {
  if (!orderId || !paymentId || !keySecret) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return signaturesMatch(expected, signature);
}

/**
 * Verify a webhook signature: HMAC-SHA256(raw request body,
 * webhook_secret). The body must be the exact raw bytes Razorpay
 * sent — re-serializing parsed JSON can change whitespace/key order
 * and break the signature, which is why the webhook route uses
 * express.raw() instead of the JSON parser.
 */
function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
  if (!rawBody || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  return signaturesMatch(expected, signature);
}

function createRazorpayClient({
  keyId,
  keySecret,
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_BASE_URL,
} = {}) {
  if (!keyId || !keySecret) {
    throw new Error('createRazorpayClient requires keyId and keySecret');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('createRazorpayClient requires a fetch implementation');
  }

  return {
    /**
     * Create a Razorpay order. Amount is integer paise computed by
     * OUR server from the booking total — the client never sends a
     * price, so it cannot pay less than the booking costs.
     * Any Razorpay/network failure becomes a 502 with a safe message;
     * the booking simply stays pending and the user can retry.
     */
    async createOrder({ amountCents, currency = 'INR', receipt, notes }) {
      let response;
      try {
        response = await fetchImpl(`${baseUrl}/orders`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization:
              'Basic ' +
              Buffer.from(`${keyId}:${keySecret}`).toString('base64'),
          },
          body: JSON.stringify({
            amount: amountCents,
            currency,
            receipt,
            notes,
          }),
          signal: AbortSignal.timeout(10000),
        });
      } catch {
        throw new HttpError(
          502,
          'Could not reach the payment provider. Please try again.'
        );
      }

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        // Non-JSON response from the provider.
      }

      if (!response.ok || !payload || !payload.id) {
        // Log the provider's error server-side for debugging, but
        // never leak provider internals (or anything key-shaped)
        // to the client.
        console.error(
          'Razorpay order creation failed:',
          response.status,
          payload && payload.error ? payload.error.description : payload
        );
        throw new HttpError(
          502,
          'Payment provider could not create an order. Please try again.'
        );
      }

      // Trust, but verify: the order must be for exactly the amount
      // and currency we asked for.
      if (payload.amount !== amountCents || payload.currency !== currency) {
        console.error('Razorpay order amount/currency mismatch:', payload);
        throw new HttpError(
          502,
          'Payment provider returned an unexpected order. Please try again.'
        );
      }

      return {
        orderId: payload.id,
        amountCents: payload.amount,
        currency: payload.currency,
        status: payload.status,
      };
    },
  };
}

module.exports = {
  resolveRazorpayConfig,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  createRazorpayClient,
};
