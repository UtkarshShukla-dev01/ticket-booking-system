'use strict';

/**
 * Phase 5 payment tests. No network, no real Razorpay keys:
 * - signature/config/client units use node:crypto directly and a
 *   mocked fetch for the Razorpay REST API;
 * - route tests run the real app + payment service against an
 *   in-memory fake payment repository implementing the same
 *   contract (statuses, idempotency, amount checks) as the SQL
 *   repository. The real SQL is verified separately against
 *   embedded PostgreSQL.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { createApp } = require('../src/app');
const { HttpError } = require('../src/utils/httpError');
const { signAuthToken } = require('../src/utils/authTokens');
const {
  resolveRazorpayConfig,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  createRazorpayClient,
} = require('../src/payments/razorpay');
const { createPaymentService } = require('../src/services/paymentService');

const TEST_SECRET = 'test-secret-that-is-long-enough-for-hs256';
const KEY_ID = 'rzp_test_keyid123';
const KEY_SECRET = 'test-key-secret';
const WEBHOOK_SECRET = 'test-webhook-secret';

const checkoutSignature = (orderId, paymentId, secret = KEY_SECRET) =>
  crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

const webhookSignature = (rawBody, secret = WEBHOOK_SECRET) =>
  crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

/* ---------------- config + signature units ---------------- */

test('razorpay config: unset = mock gateway, both set = configured, one set = error', () => {
  assert.equal(resolveRazorpayConfig({}).configured, false);
  const both = resolveRazorpayConfig({
    RAZORPAY_KEY_ID: KEY_ID,
    RAZORPAY_KEY_SECRET: KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
  });
  assert.equal(both.configured, true);
  assert.equal(both.keyId, KEY_ID);
  assert.throws(
    () => resolveRazorpayConfig({ RAZORPAY_KEY_ID: KEY_ID }),
    /must be set together/
  );
  assert.throws(
    () => resolveRazorpayConfig({ RAZORPAY_KEY_SECRET: KEY_SECRET }),
    /must be set together/
  );
});

test('checkout signature: valid passes, tampered/wrong-secret fails', () => {
  const signature = checkoutSignature('order_1', 'pay_1');
  assert.equal(
    verifyCheckoutSignature({
      orderId: 'order_1',
      paymentId: 'pay_1',
      signature,
      keySecret: KEY_SECRET,
    }),
    true
  );
  // Different payment id with the same signature (tampering).
  assert.equal(
    verifyCheckoutSignature({
      orderId: 'order_1',
      paymentId: 'pay_evil',
      signature,
      keySecret: KEY_SECRET,
    }),
    false
  );
  // Signature made with a guessed secret.
  assert.equal(
    verifyCheckoutSignature({
      orderId: 'order_1',
      paymentId: 'pay_1',
      signature: checkoutSignature('order_1', 'pay_1', 'guessed'),
      keySecret: KEY_SECRET,
    }),
    false
  );
  assert.equal(
    verifyCheckoutSignature({
      orderId: 'order_1',
      paymentId: 'pay_1',
      signature: 'short',
      keySecret: KEY_SECRET,
    }),
    false
  );
});

test('webhook signature is over the raw body bytes', () => {
  const raw = Buffer.from('{"event":"payment.captured", "x": 1}');
  assert.equal(
    verifyWebhookSignature({
      rawBody: raw,
      signature: webhookSignature(raw),
      webhookSecret: WEBHOOK_SECRET,
    }),
    true
  );
  // Same JSON, different whitespace -> different signature.
  const reserialized = Buffer.from('{"event":"payment.captured","x":1}');
  assert.equal(
    verifyWebhookSignature({
      rawBody: reserialized,
      signature: webhookSignature(raw),
      webhookSecret: WEBHOOK_SECRET,
    }),
    false
  );
});

test('razorpay client creates an order via REST with basic auth', async () => {
  let seen;
  const client = createRazorpayClient({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    baseUrl: 'https://razorpay.example/v1',
    fetchImpl: async (url, options) => {
      seen = { url, options };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'order_abc',
          amount: 62500,
          currency: 'INR',
          status: 'created',
        }),
      };
    },
  });

  const order = await client.createOrder({
    amountCents: 62500,
    currency: 'INR',
    receipt: 'booking_7',
    notes: { booking_id: '7' },
  });

  assert.equal(order.orderId, 'order_abc');
  assert.equal(seen.url, 'https://razorpay.example/v1/orders');
  assert.equal(
    seen.options.headers.authorization,
    'Basic ' + Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')
  );
  assert.deepEqual(JSON.parse(seen.options.body), {
    amount: 62500,
    currency: 'INR',
    receipt: 'booking_7',
    notes: { booking_id: '7' },
  });
});

test('razorpay client maps provider/network failures to 502', async () => {
  const failing = createRazorpayClient({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      json: async () => ({
        error: { description: 'Authentication failed' },
      }),
    }),
  });
  await assert.rejects(
    failing.createOrder({ amountCents: 100, receipt: 'booking_1' }),
    (err) => err instanceof HttpError && err.status === 502
  );

  const unreachable = createRazorpayClient({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  await assert.rejects(
    unreachable.createOrder({ amountCents: 100, receipt: 'booking_1' }),
    (err) => err instanceof HttpError && err.status === 502
  );

  const mismatched = createRazorpayClient({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 'order_x', amount: 1, currency: 'INR' }),
    }),
  });
  await assert.rejects(
    mismatched.createOrder({ amountCents: 62500, receipt: 'booking_1' }),
    (err) => err instanceof HttpError && err.status === 502
  );
});

/* ---------------- fake payment repository ---------------- */

function createFakePaymentRepository() {
  const bookings = new Map();
  const payments = [];
  let nextBookingId = 1;
  let nextPaymentId = 1;

  function detail(booking) {
    return {
      id: booking.id,
      status: booking.status,
      totalAmountCents: booking.totalAmountCents,
      expiresAt: booking.expiresAt,
    };
  }

  return {
    payments,
    addBooking({ userId = 1, totalAmountCents = 62500, status = 'pending', expired = false } = {}) {
      const booking = {
        id: nextBookingId++,
        userId,
        totalAmountCents,
        status,
        expiresAt: new Date(Date.now() + (expired ? -1000 : 10 * 60 * 1000)).toISOString(),
      };
      bookings.set(booking.id, booking);
      return booking;
    },
    getBooking(id) {
      return bookings.get(id);
    },

    async getPayableBooking(bookingId, userId) {
      const booking = bookings.get(bookingId);
      if (!booking || booking.userId !== userId) {
        throw new HttpError(404, `Booking ${bookingId} not found`);
      }
      if (booking.status === 'confirmed') {
        throw new HttpError(409, 'This booking is already confirmed');
      }
      if (booking.status === 'cancelled') {
        throw new HttpError(409, 'This booking has been cancelled');
      }
      if (
        booking.status === 'expired' ||
        (booking.status === 'pending' && new Date(booking.expiresAt) <= new Date())
      ) {
        throw new HttpError(410, 'This booking hold has expired');
      }
      return {
        id: booking.id,
        totalAmountCents: booking.totalAmountCents,
        expiresAt: booking.expiresAt,
      };
    },

    async findReusableOrder(bookingId, provider, amountCents) {
      const payment = [...payments]
        .reverse()
        .find(
          (p) =>
            p.bookingId === bookingId &&
            p.provider === provider &&
            p.status === 'created' &&
            p.orderId &&
            p.amountCents === amountCents
        );
      return payment
        ? {
            paymentId: payment.id,
            orderId: payment.orderId,
            amountCents: payment.amountCents,
            currency: payment.currency,
          }
        : null;
    },

    async recordOrder({ bookingId, provider, orderId, amountCents, currency }) {
      const payment = {
        id: nextPaymentId++,
        bookingId,
        provider,
        orderId,
        paymentId: null,
        amountCents,
        currency,
        status: 'created',
      };
      payments.push(payment);
      return payment.id;
    },

    async attemptMockPayment({ bookingId, userId, orderId, method, cardLast4, outcome }) {
      const booking = bookings.get(bookingId);
      if (!booking || booking.userId !== userId) {
        throw new HttpError(404, `Booking ${bookingId} not found`);
      }
      const payment = payments.find((p) => p.orderId === orderId);
      if (!payment || payment.bookingId !== bookingId || payment.provider !== 'mock') {
        throw new HttpError(400, 'Payment order does not match this booking');
      }
      if (payment.amountCents !== booking.totalAmountCents) {
        throw new HttpError(400, 'Payment amount does not match the booking total');
      }
      if (payment.status === 'paid') return { outcome: 'paid', booking: detail(booking) };
      if (payment.status === 'failed') {
        throw new HttpError(409, 'This payment attempt already failed. Start a new payment to retry.');
      }
      if (booking.status === 'expired' || new Date(booking.expiresAt) <= new Date()) {
        throw new HttpError(410, 'This booking hold has expired and its seats were released');
      }
      if (booking.status !== 'pending') {
        throw new HttpError(409, `This booking is already ${booking.status}`);
      }
      payment.method = method;
      payment.cardLast4 = cardLast4;
      payment.paymentId = `mock_pay_test_${payment.id}`;
      if (outcome.status === 'failed') {
        payment.status = 'failed';
        payment.failureReason = outcome.reason;
        return { outcome: 'failed', reason: outcome.reason, message: outcome.message };
      }
      payment.status = 'paid';
      booking.status = 'confirmed';
      booking.expiresAt = null;
      return { outcome: 'paid', booking: detail(booking) };
    },

    async completeVerifiedPayment({ bookingId, userId, orderId, paymentId }) {
      const booking = bookings.get(bookingId);
      if (!booking || booking.userId !== userId) {
        throw new HttpError(404, `Booking ${bookingId} not found`);
      }
      const payment = payments.find((p) => p.orderId === orderId);
      if (!payment || payment.bookingId !== bookingId) {
        throw new HttpError(400, 'Payment order does not match this booking');
      }
      if (payment.amountCents !== booking.totalAmountCents) {
        throw new HttpError(
          400,
          'Payment amount does not match the booking total'
        );
      }
      if (payment.status === 'paid') {
        if (payment.paymentId === paymentId) return detail(booking);
        throw new HttpError(
          409,
          'This booking was already paid with a different payment'
        );
      }
      payment.status = 'paid';
      payment.paymentId = paymentId;
      if (booking.status !== 'pending') {
        throw new HttpError(410, 'Payment captured but hold not active');
      }
      booking.status = 'confirmed';
      booking.expiresAt = null;
      return detail(booking);
    },

    async completeWebhookPayment({ orderId, paymentId, amountCents, currency }) {
      const payment = payments.find((p) => p.orderId === orderId);
      if (!payment) return { handled: false, reason: 'unknown-order' };
      if (
        amountCents !== undefined &&
        (payment.amountCents !== amountCents ||
          (currency && payment.currency !== currency))
      ) {
        return { handled: false, reason: 'amount-mismatch' };
      }
      if (payment.status === 'paid') {
        return { handled: true, outcome: 'already-settled' };
      }
      payment.status = 'paid';
      payment.paymentId = paymentId;
      const booking = bookings.get(payment.bookingId);
      if (booking.status === 'pending') {
        booking.status = 'confirmed';
        booking.expiresAt = null;
        return { handled: true, outcome: 'confirmed' };
      }
      return { handled: true, outcome: 'paid-but-booking-not-confirmable' };
    },

    async markPaymentFailed({ orderId, paymentId }) {
      const payment = payments.find(
        (p) => p.orderId === orderId && p.status === 'created'
      );
      if (!payment) return { handled: false };
      payment.status = 'failed';
      payment.paymentId = paymentId || null;
      return { handled: true };
    },
  };
}

/* ---------------- route tests ---------------- */

const stubCatalogRepository = {
  async listMovies() { return []; },
  async listUpcomingShows() { return []; },
  async getShowById() { return null; },
  async getShowSeats() { return null; },
};
const stubBookingRepository = {
  async createBooking() { throw new Error('not used'); },
  async listBookingsForUser() { return []; },
  async getBookingForUser() { return null; },
  async confirmBooking() { throw new Error('legacy confirm must not run'); },
  async cancelBooking() { throw new Error('not used'); },
};

const tokenFor = (id) =>
  signAuthToken({ id, role: 'customer' }, { secret: TEST_SECRET, expiresIn: '1h' });
const authA = () => ({ authorization: `Bearer ${tokenFor(1)}` });
const authB = () => ({ authorization: `Bearer ${tokenFor(2)}` });

async function startApp(paymentService) {
  const app = createApp({
    repository: stubCatalogRepository,
    bookingRepository: stubBookingRepository,
    paymentService,
    jwtSecret: TEST_SECRET,
    bookingHoldMinutes: 10,
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

async function request(baseUrl, method, path, { body, rawBody, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/* Mock gateway mode (no keys) */

let simServer;
let simBase;
let simRepo;

before(async () => {
  simRepo = createFakePaymentRepository();
  const service = createPaymentService({
    paymentRepository: simRepo,
    razorpayConfig: resolveRazorpayConfig({}),
  });
  ({ server: simServer, baseUrl: simBase } = await startApp(service));
});

after(async () => {
  await new Promise((resolve) => simServer.close(resolve));
});

const mockOrder = async (bookingId, headers = authA()) => {
  const res = await request(
    simBase,
    'POST',
    `/api/bookings/${bookingId}/payment/order`,
    { headers }
  );
  assert.equal(res.status, 200);
  return res.body.data;
};
const mockPay = (bookingId, body, headers = authA()) =>
  request(simBase, 'POST', `/api/bookings/${bookingId}/payment/mock/pay`, {
    headers,
    body,
  });
const SUCCESS_CARD_BODY = {
  method: 'card',
  cardNumber: '4111 1111 1111 1111',
  expiry: '12/28',
  cvv: '123',
};

test('mock mode: order is mock, direct confirm is blocked, success card confirms', async () => {
  const booking = simRepo.addBooking();
  const order = await mockOrder(booking.id);
  assert.equal(order.provider, 'mock');
  assert.match(order.orderId, /^mock_order_/);
  assert.equal(order.amount, 62500);
  assert.equal(order.currency, 'INR');
  assert.ok(order.expiresAt);
  assert.equal(order.keyId, undefined);

  // Repeat order reuses the open mock order.
  assert.equal((await mockOrder(booking.id)).orderId, order.orderId);

  // Free confirm no longer bypasses payment in mock mode.
  const free = await request(simBase, 'POST', `/api/bookings/${booking.id}/confirm`, {
    headers: authA(),
  });
  assert.equal(free.status, 402);
  assert.equal(free.body.error.code, 'payment_required');
  assert.equal(simRepo.getBooking(booking.id).status, 'pending');

  const paid = await mockPay(booking.id, { orderId: order.orderId, ...SUCCESS_CARD_BODY });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.data.status, 'confirmed');

  const payment = simRepo.payments.find((p) => p.orderId === order.orderId);
  assert.equal(payment.provider, 'mock');
  assert.equal(payment.status, 'paid');
  assert.equal(payment.method, 'card');
  assert.equal(payment.cardLast4, '1111');
  // Full card number / CVV are never persisted.
  assert.equal(JSON.stringify(payment).includes('4111111111111111'), false);
  assert.equal('cvv' in payment, false);

  // Idempotent re-pay of the same order.
  const again = await mockPay(booking.id, { orderId: order.orderId, ...SUCCESS_CARD_BODY });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.status, 'confirmed');

  // Razorpay verify refuses in mock mode.
  const verify = await request(
    simBase,
    'POST',
    `/api/bookings/${booking.id}/payment/verify`,
    {
      headers: authA(),
      body: {
        razorpay_order_id: 'order_x',
        razorpay_payment_id: 'pay_x',
        razorpay_signature: 'sig',
      },
    }
  );
  assert.equal(verify.status, 409);
});

test('mock mode: decline + insufficient funds stay pending, retry succeeds', async () => {
  const booking = simRepo.addBooking();
  const order1 = await mockOrder(booking.id);
  const declined = await mockPay(booking.id, {
    orderId: order1.orderId,
    method: 'card',
    cardNumber: '4000 0000 0000 0002',
    expiry: '12/28',
    cvv: '123',
  });
  assert.equal(declined.status, 402);
  assert.equal(declined.body.error.code, 'card_declined');
  assert.equal(simRepo.getBooking(booking.id).status, 'pending');
  const failedRow = simRepo.payments.find((p) => p.orderId === order1.orderId);
  assert.equal(failedRow.status, 'failed');
  assert.equal(failedRow.failureReason, 'card_declined');
  assert.equal(failedRow.cardLast4, '0002');

  // A failed order cannot be reused.
  const reuse = await mockPay(booking.id, { orderId: order1.orderId, ...SUCCESS_CARD_BODY });
  assert.equal(reuse.status, 409);

  // Retry gets a fresh order; insufficient-funds card fails too.
  const order2 = await mockOrder(booking.id);
  assert.notEqual(order2.orderId, order1.orderId);
  const insufficient = await mockPay(booking.id, {
    orderId: order2.orderId,
    method: 'card',
    cardNumber: '4000000000009995',
    expiry: '12/28',
    cvv: '123',
  });
  assert.equal(insufficient.status, 402);
  assert.equal(insufficient.body.error.code, 'insufficient_funds');
  assert.equal(simRepo.getBooking(booking.id).status, 'pending');

  // Unknown Luhn-valid card is refused with guidance, not charged.
  const order3 = await mockOrder(booking.id);
  const unknown = await mockPay(booking.id, {
    orderId: order3.orderId,
    method: 'card',
    cardNumber: '4242 4242 4242 4242',
    expiry: '12/28',
    cvv: '123',
  });
  assert.equal(unknown.status, 402);
  assert.equal(unknown.body.error.code, 'unsupported_test_card');

  const order4 = await mockOrder(booking.id);
  const paid = await mockPay(booking.id, { orderId: order4.orderId, ...SUCCESS_CARD_BODY });
  assert.equal(paid.status, 200);
  assert.equal(simRepo.getBooking(booking.id).status, 'confirmed');
});

test('mock mode: UPI success/failure outcomes', async () => {
  const booking = simRepo.addBooking();
  const order1 = await mockOrder(booking.id);
  const failed = await mockPay(booking.id, {
    orderId: order1.orderId,
    method: 'upi',
    upiId: 'failure@mockpay',
  });
  assert.equal(failed.status, 402);
  assert.equal(failed.body.error.code, 'upi_failed');
  assert.equal(simRepo.getBooking(booking.id).status, 'pending');

  const order2 = await mockOrder(booking.id);
  const paid = await mockPay(booking.id, {
    orderId: order2.orderId,
    method: 'upi',
    upiId: 'success@mockpay',
  });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.data.status, 'confirmed');
  const payment = simRepo.payments.find((p) => p.orderId === order2.orderId);
  assert.equal(payment.method, 'upi');
  assert.equal(payment.cardLast4, null);
});

test('mock mode: instrument validation (Luhn, expiry, CVV, UPI, method)', async () => {
  const booking = simRepo.addBooking();
  const order = await mockOrder(booking.id);
  const cases = [
    { method: 'card', cardNumber: '4111 1111 1111 1112', expiry: '12/28', cvv: '123' }, // Luhn fail
    { method: 'card', cardNumber: '4111111111111111', expiry: '01/20', cvv: '123' }, // expired
    { method: 'card', cardNumber: '4111111111111111', expiry: '13/28', cvv: '123' }, // bad month
    { method: 'card', cardNumber: '4111111111111111', expiry: '12/28', cvv: '12' }, // bad CVV
    { method: 'upi', upiId: 'not-a-upi-id' },
    { method: 'netbanking' },
  ];
  for (const body of cases) {
    const res = await mockPay(booking.id, { orderId: order.orderId, ...body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'validation_error');
  }
  // Validation failures do not consume the order.
  const paid = await mockPay(booking.id, { orderId: order.orderId, ...SUCCESS_CARD_BODY });
  assert.equal(paid.status, 200);
});

test('mock mode: expired hold is 410 for order and pay', async () => {
  const booking = simRepo.addBooking({ expired: true });
  const order = await request(
    simBase,
    'POST',
    `/api/bookings/${booking.id}/payment/order`,
    { headers: authA() }
  );
  assert.equal(order.status, 410);

  const live = simRepo.addBooking();
  const liveOrder = await mockOrder(live.id);
  simRepo.getBooking(live.id).expiresAt = new Date(Date.now() - 1000).toISOString();
  const paid = await mockPay(live.id, { orderId: liveOrder.orderId, ...SUCCESS_CARD_BODY });
  assert.equal(paid.status, 410);
  assert.equal(simRepo.getBooking(live.id).status, 'pending');
});

test('payment endpoints require auth and hide other users bookings', async () => {
  const booking = simRepo.addBooking();
  assert.equal(
    (await request(simBase, 'POST', `/api/bookings/${booking.id}/payment/order`))
      .status,
    401
  );
  assert.equal(
    (
      await request(simBase, 'POST', `/api/bookings/${booking.id}/payment/order`, {
        headers: authB(),
      })
    ).status,
    404
  );
  const order = await mockOrder(booking.id);
  assert.equal(
    (await mockPay(booking.id, { orderId: order.orderId, ...SUCCESS_CARD_BODY }, authB()))
      .status,
    404
  );
  assert.equal(simRepo.getBooking(booking.id).status, 'pending');
});

/* Razorpay mode (mocked provider) */

test('razorpay mode: order, blocked free confirm, verify, webhook idempotency', async (t) => {
  const repo = createFakePaymentRepository();
  let orderCalls = 0;
  const service = createPaymentService({
    paymentRepository: repo,
    razorpayConfig: resolveRazorpayConfig({
      RAZORPAY_KEY_ID: KEY_ID,
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    }),
    razorpayClient: {
      async createOrder({ amountCents, currency, receipt }) {
        orderCalls += 1;
        assert.equal(receipt.startsWith('booking_'), true);
        return {
          orderId: `order_test_${orderCalls}`,
          amountCents,
          currency,
          status: 'created',
        };
      },
    },
  });
  const { server, baseUrl } = await startApp(service);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const booking = repo.addBooking();

  // Free confirm is blocked when Razorpay is configured.
  const free = await request(baseUrl, 'POST', `/api/bookings/${booking.id}/confirm`, {
    headers: authA(),
  });
  assert.equal(free.status, 402);
  assert.equal(repo.getBooking(booking.id).status, 'pending');

  // Order creation returns public key + server amount; repeat reuses.
  const order = await request(
    baseUrl,
    'POST',
    `/api/bookings/${booking.id}/payment/order`,
    { headers: authA() }
  );
  assert.equal(order.status, 200);
  assert.equal(order.body.data.provider, 'razorpay');
  assert.equal(order.body.data.keyId, KEY_ID);
  assert.equal(order.body.data.amount, 62500);
  assert.equal(order.body.data.currency, 'INR');
  const orderId = order.body.data.orderId;

  const reused = await request(
    baseUrl,
    'POST',
    `/api/bookings/${booking.id}/payment/order`,
    { headers: authA() }
  );
  assert.equal(reused.body.data.orderId, orderId);
  assert.equal(orderCalls, 1);

  // Bad signature cannot confirm.
  const bad = await request(
    baseUrl,
    'POST',
    `/api/bookings/${booking.id}/payment/verify`,
    {
      headers: authA(),
      body: {
        razorpay_order_id: orderId,
        razorpay_payment_id: 'pay_1',
        razorpay_signature: checkoutSignature(orderId, 'pay_1', 'wrong'),
      },
    }
  );
  assert.equal(bad.status, 400);
  assert.equal(repo.getBooking(booking.id).status, 'pending');

  // Order belonging to a different booking is rejected even with a
  // signature that is valid for that order/payment pair.
  const other = repo.addBooking();
  const otherOrder = await request(
    baseUrl,
    'POST',
    `/api/bookings/${other.id}/payment/order`,
    { headers: authA() }
  );
  const mismatch = await request(
    baseUrl,
    'POST',
    `/api/bookings/${booking.id}/payment/verify`,
    {
      headers: authA(),
      body: {
        razorpay_order_id: otherOrder.body.data.orderId,
        razorpay_payment_id: 'pay_2',
        razorpay_signature: checkoutSignature(
          otherOrder.body.data.orderId,
          'pay_2'
        ),
      },
    }
  );
  assert.equal(mismatch.status, 400);
  assert.equal(repo.getBooking(booking.id).status, 'pending');

  // Valid signature confirms; re-verify is idempotent.
  const goodBody = {
    razorpay_order_id: orderId,
    razorpay_payment_id: 'pay_1',
    razorpay_signature: checkoutSignature(orderId, 'pay_1'),
  };
  const verified = await request(
    baseUrl,
    'POST',
    `/api/bookings/${booking.id}/payment/verify`,
    { headers: authA(), body: goodBody }
  );
  assert.equal(verified.status, 200);
  assert.equal(verified.body.data.status, 'confirmed');

  const reverified = await request(
    baseUrl,
    'POST',
    `/api/bookings/${booking.id}/payment/verify`,
    { headers: authA(), body: goodBody }
  );
  assert.equal(reverified.status, 200);
  assert.equal(reverified.body.data.status, 'confirmed');

  // Webhook for the same payment is an idempotent no-op, and a
  // webhook can settle a booking on its own (closed-tab case).
  const webhookFor = (oid, pid, amount) =>
    JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: pid, order_id: oid, amount, currency: 'INR' },
        },
      },
    });

  const rawSame = webhookFor(orderId, 'pay_1', 62500);
  const hookSame = await request(baseUrl, 'POST', '/api/payments/webhook', {
    rawBody: rawSame,
    headers: { 'x-razorpay-signature': webhookSignature(rawSame) },
  });
  assert.equal(hookSame.status, 200);
  assert.equal(hookSame.body.data.handled, true);

  const rawOther = webhookFor(otherOrder.body.data.orderId, 'pay_9', 62500);
  const hookOther = await request(baseUrl, 'POST', '/api/payments/webhook', {
    rawBody: rawOther,
    headers: { 'x-razorpay-signature': webhookSignature(rawOther) },
  });
  assert.equal(hookOther.status, 200);
  assert.equal(repo.getBooking(other.id).status, 'confirmed');

  // Bad webhook signature and amount mismatch are rejected/ignored.
  const badHook = await request(baseUrl, 'POST', '/api/payments/webhook', {
    rawBody: rawOther,
    headers: { 'x-razorpay-signature': 'deadbeef' },
  });
  assert.equal(badHook.status, 400);

  const third = repo.addBooking();
  const thirdOrder = await request(
    baseUrl,
    'POST',
    `/api/bookings/${third.id}/payment/order`,
    { headers: authA() }
  );
  const rawMismatch = webhookFor(thirdOrder.body.data.orderId, 'pay_3', 100);
  const hookMismatch = await request(baseUrl, 'POST', '/api/payments/webhook', {
    rawBody: rawMismatch,
    headers: { 'x-razorpay-signature': webhookSignature(rawMismatch) },
  });
  assert.equal(hookMismatch.status, 200);
  assert.equal(hookMismatch.body.data.handled, false);
  assert.equal(repo.getBooking(third.id).status, 'pending');

  // payment.failed marks the order failed; booking stays pending.
  const rawFailed = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_3',
          order_id: thirdOrder.body.data.orderId,
          amount: 62500,
          currency: 'INR',
        },
      },
    },
  });
  const hookFailed = await request(baseUrl, 'POST', '/api/payments/webhook', {
    rawBody: rawFailed,
    headers: { 'x-razorpay-signature': webhookSignature(rawFailed) },
  });
  assert.equal(hookFailed.status, 200);
  assert.equal(
    repo.payments.find((p) => p.orderId === thirdOrder.body.data.orderId).status,
    'failed'
  );
  assert.equal(repo.getBooking(third.id).status, 'pending');

  // Normal JSON routes still work alongside the raw webhook route.
  const movies = await request(baseUrl, 'GET', '/api/movies');
  assert.equal(movies.status, 200);
});
