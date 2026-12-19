'use strict';

/**
 * Mock payment gateway (demo only — no real money, no external
 * account needed). It behaves like a real gateway's test mode:
 * the server creates an order, the payer submits card/UPI details,
 * and only documented test credentials succeed:
 *
 *   Card 4111 1111 1111 1111  -> success
 *   Card 4000 0000 0000 0002  -> declined (card_declined)
 *   Card 4000 0000 0000 9995  -> declined (insufficient_funds)
 *   Any other card            -> declined (unsupported_test_card)
 *   UPI  success@mockpay      -> success
 *   UPI  failure@mockpay      -> failed (upi_failed)
 *   Any other UPI id          -> failed (unsupported_test_upi)
 *
 * Only documented credentials succeed, so a real card typed into
 * the demo can never "pay". Card numbers are validated in memory
 * (Luhn, expiry, CVV shape) and NEVER stored or logged — the
 * payment row keeps only the method and the card's last 4 digits.
 */

const { HttpError } = require('../utils/httpError');

const SUCCESS_CARD = '4111111111111111';
const DECLINED_CARD = '4000000000000002';
const INSUFFICIENT_FUNDS_CARD = '4000000000009995';
const SUCCESS_UPI = 'success@mockpay';
const FAILURE_UPI = 'failure@mockpay';

function validationError(message) {
  return new HttpError(400, message, 'validation_error');
}

function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function validateCard(body, now = new Date()) {
  const digits = String(body.cardNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits) || !luhnValid(digits)) {
    throw validationError('Enter a valid card number');
  }
  const expiry = String(body.expiry || '').trim();
  const match = expiry.match(/^(\d{2})\/(\d{2}|\d{4})$/);
  if (!match) throw validationError('Enter expiry as MM/YY');
  const month = Number(match[1]);
  const year = match[2].length === 2 ? 2000 + Number(match[2]) : Number(match[2]);
  if (month < 1 || month > 12) throw validationError('Enter expiry as MM/YY');
  // A card is valid through the end of its expiry month.
  const endOfExpiryMonth = new Date(Date.UTC(year, month, 1));
  if (endOfExpiryMonth <= now) {
    throw validationError('This card has expired');
  }
  if (!/^\d{3}$/.test(String(body.cvv || '').trim())) {
    throw validationError('Enter the 3-digit CVV');
  }
  return { method: 'card', cardLast4: digits.slice(-4), digits };
}

function validateUpi(body) {
  const upiId = String(body.upiId || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,}@[a-z]{2,}$/.test(upiId)) {
    throw validationError('Enter a valid UPI id, e.g. success@mockpay');
  }
  return { method: 'upi', cardLast4: null, upiId };
}

/**
 * Validate the submitted instrument and decide the deterministic
 * outcome. Returns { method, cardLast4, outcome } where outcome is
 * { status: 'paid' } or { status: 'failed', reason, message }.
 * The full card number never leaves this function.
 */
function evaluateMockPayment(body = {}, now = new Date()) {
  if (body.method === 'card') {
    const { method, cardLast4, digits } = validateCard(body, now);
    if (digits === SUCCESS_CARD) return { method, cardLast4, outcome: { status: 'paid' } };
    if (digits === DECLINED_CARD) {
      return { method, cardLast4, outcome: { status: 'failed', reason: 'card_declined', message: 'Your card was declined. Try the success test card 4111 1111 1111 1111.' } };
    }
    if (digits === INSUFFICIENT_FUNDS_CARD) {
      return { method, cardLast4, outcome: { status: 'failed', reason: 'insufficient_funds', message: 'Insufficient funds on this card. Try the success test card 4111 1111 1111 1111.' } };
    }
    return { method, cardLast4, outcome: { status: 'failed', reason: 'unsupported_test_card', message: 'This mock gateway only accepts documented test cards. Use 4111 1111 1111 1111 to succeed.' } };
  }
  if (body.method === 'upi') {
    const { method, cardLast4, upiId } = validateUpi(body);
    if (upiId === SUCCESS_UPI) return { method, cardLast4, outcome: { status: 'paid' } };
    if (upiId === FAILURE_UPI) {
      return { method, cardLast4, outcome: { status: 'failed', reason: 'upi_failed', message: 'UPI payment failed. Try success@mockpay.' } };
    }
    return { method, cardLast4, outcome: { status: 'failed', reason: 'unsupported_test_upi', message: 'This mock gateway only accepts documented test UPI ids. Use success@mockpay to succeed.' } };
  }
  throw validationError("Payment method must be 'card' or 'upi'");
}

module.exports = {
  evaluateMockPayment,
  luhnValid,
  SUCCESS_CARD,
  DECLINED_CARD,
  INSUFFICIENT_FUNDS_CARD,
  SUCCESS_UPI,
  FAILURE_UPI,
};
