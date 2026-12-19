'use strict';

/**
 * Booking API tests with an in-memory fake booking repository.
 * The fake implements the same contract as the real repository —
 * same shapes, same HttpError statuses, same pricing rule, lazy
 * hold expiry, owner-only access — so these tests cover routing,
 * auth, validation and the booking state machine without a live
 * database. The real SQL/transaction behaviour is verified
 * separately against embedded PostgreSQL.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { createApp } = require('../src/app');
const { HttpError } = require('../src/utils/httpError');
const { priceForSeat } = require('../src/utils/bookingRules');
const { signAuthToken } = require('../src/utils/authTokens');

const TEST_SECRET = 'test-secret-at-least-32-characters-long';

const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000);
const past = () => new Date(Date.now() - 60 * 60 * 1000);

function createFakeBookingRepository() {
  const shows = new Map([
    [1, { id: 1, screenId: 1, startsAt: future(), basePriceCents: 25000 }],
    [2, { id: 2, screenId: 1, startsAt: past(), basePriceCents: 25000 }],
    [3, { id: 3, screenId: 2, startsAt: future(), basePriceCents: 30000 }],
  ]);
  const seats = new Map([
    [1, { id: 1, screenId: 1, row: 'E', number: 5, type: 'standard' }],
    [2, { id: 2, screenId: 1, row: 'E', number: 6, type: 'standard' }],
    [3, { id: 3, screenId: 1, row: 'G', number: 1, type: 'premium' }],
    [4, { id: 4, screenId: 1, row: 'G', number: 2, type: 'premium' }],
    [5, { id: 5, screenId: 1, row: 'A', number: 1, type: 'standard' }],
    [6, { id: 6, screenId: 1, row: 'A', number: 2, type: 'standard' }],
    [100, { id: 100, screenId: 2, row: 'A', number: 1, type: 'standard' }],
  ]);
  const bookings = new Map();
  let nextId = 1;

  function expireStale({ showId = null, userId = null } = {}) {
    for (const booking of bookings.values()) {
      if (
        booking.status === 'pending' &&
        booking.expiresAt &&
        booking.expiresAt <= new Date() &&
        (showId === null || booking.showId === showId) &&
        (userId === null || booking.userId === userId)
      ) {
        booking.status = 'expired';
      }
    }
  }

  function toDetail(booking) {
    const show = shows.get(booking.showId);
    return {
      id: booking.id,
      status: booking.status,
      totalAmountCents: booking.totalAmountCents,
      expiresAt: booking.expiresAt ? booking.expiresAt.toISOString() : null,
      createdAt: booking.createdAt.toISOString(),
      updatedAt: booking.updatedAt.toISOString(),
      show: {
        id: show.id,
        startsAt: show.startsAt.toISOString(),
        basePriceCents: show.basePriceCents,
        movie: { id: 1, title: 'The Last Metro' },
        screen: { id: show.screenId, name: `Screen ${show.screenId}` },
      },
      seats: booking.seats.map((seat) => ({ ...seat })),
    };
  }

  function ownedBooking(bookingId, userId) {
    const booking = bookings.get(bookingId);
    return booking && booking.userId === userId ? booking : null;
  }

  return {
    // Test helper: force a hold into the past.
    _forceExpire(bookingId) {
      bookings.get(bookingId).expiresAt = past();
    },

    async createBooking({ userId, showId, seatIds, holdMinutes }) {
      expireStale({ showId });
      const show = shows.get(showId);
      if (!show) throw new HttpError(404, `Show ${showId} not found`);
      if (show.startsAt <= new Date()) {
        throw new HttpError(400, 'This show has already started');
      }
      for (const seatId of seatIds) {
        if (!seats.has(seatId)) {
          throw new HttpError(400, 'One or more selected seats do not exist');
        }
        if (seats.get(seatId).screenId !== show.screenId) {
          throw new HttpError(
            400,
            'One or more selected seats do not belong to this show'
          );
        }
      }
      const taken = new Set();
      for (const booking of bookings.values()) {
        if (
          booking.showId === showId &&
          (booking.status === 'pending' || booking.status === 'confirmed')
        ) {
          booking.seats.forEach((seat) => taken.add(seat.id));
        }
      }
      if (seatIds.some((seatId) => taken.has(seatId))) {
        throw new HttpError(
          409,
          'One or more selected seats are already booked for this show'
        );
      }
      const pricedSeats = seatIds.map((seatId) => {
        const seat = seats.get(seatId);
        return {
          id: seat.id,
          row: seat.row,
          number: seat.number,
          type: seat.type,
          priceCents: priceForSeat(show.basePriceCents, seat.type),
        };
      });
      const booking = {
        id: nextId++,
        userId,
        showId,
        status: 'pending',
        totalAmountCents: pricedSeats.reduce((sum, s) => sum + s.priceCents, 0),
        expiresAt: new Date(Date.now() + holdMinutes * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
        seats: pricedSeats,
      };
      bookings.set(booking.id, booking);
      return toDetail(booking);
    },

    async listBookingsForUser(userId, { limit = 50 } = {}) {
      expireStale({ userId });
      return [...bookings.values()]
        .filter((booking) => booking.userId === userId)
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map(toDetail);
    },

    async getBookingForUser(bookingId, userId) {
      expireStale({ userId });
      const booking = ownedBooking(bookingId, userId);
      return booking ? toDetail(booking) : null;
    },

    async confirmBooking(bookingId, userId) {
      expireStale({ userId });
      const booking = ownedBooking(bookingId, userId);
      if (!booking) throw new HttpError(404, `Booking ${bookingId} not found`);
      if (booking.status === 'confirmed') return toDetail(booking);
      if (booking.status === 'cancelled') {
        throw new HttpError(409, 'This booking has been cancelled');
      }
      if (booking.status === 'expired') {
        throw new HttpError(
          410,
          'This booking hold has expired and its seats were released'
        );
      }
      if (shows.get(booking.showId).startsAt <= new Date()) {
        throw new HttpError(409, 'This show has already started');
      }
      booking.status = 'confirmed';
      booking.expiresAt = null;
      return toDetail(booking);
    },

    async cancelBooking(bookingId, userId) {
      expireStale({ userId });
      const booking = ownedBooking(bookingId, userId);
      if (!booking) throw new HttpError(404, `Booking ${bookingId} not found`);
      if (booking.status === 'cancelled') return toDetail(booking);
      if (booking.status === 'expired') {
        throw new HttpError(409, 'This booking has already expired');
      }
      if (shows.get(booking.showId).startsAt <= new Date()) {
        throw new HttpError(
          409,
          'Cannot cancel a booking for a show that has already started'
        );
      }
      booking.status = 'cancelled';
      booking.expiresAt = null;
      return toDetail(booking);
    },
  };
}

const stubCatalogRepository = {
  async listMovies() { return []; },
  async listUpcomingShows() { return []; },
  async getShowById() { return null; },
  async getShowSeats() { return null; },
};

const fakeBookingRepository = createFakeBookingRepository();
const tokenFor = (id) =>
  signAuthToken(
    { id, role: 'customer' },
    { secret: TEST_SECRET, expiresIn: '1h' }
  );
const authA = () => ({ authorization: `Bearer ${tokenFor(1)}` });
const authB = () => ({ authorization: `Bearer ${tokenFor(2)}` });

let server;
let baseUrl;

before(async () => {
  const app = createApp({
    repository: stubCatalogRepository,
    bookingRepository: fakeBookingRepository,
    jwtSecret: TEST_SECRET,
    bookingHoldMinutes: 10,
  });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function request(method, path, { body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const postBooking = (body, headers) =>
  request('POST', '/api/bookings', { body, headers });

test('booking routes require authentication', async () => {
  assert.equal((await postBooking({ showId: 1, seatIds: [1] })).status, 401);
  assert.equal((await request('GET', '/api/bookings')).status, 401);
  assert.equal((await request('GET', '/api/bookings/1')).status, 401);
  assert.equal(
    (await request('POST', '/api/bookings/1/confirm')).status,
    401
  );
  assert.equal(
    (await request('POST', '/api/bookings/1/cancel')).status,
    401
  );
});

test('POST /api/bookings creates a pending hold with server-side pricing', async () => {
  // Client tries to set its own total; the server must ignore it.
  // Standard 25000 + premium 1.5x = 37500 -> total 62500.
  const { status, body } = await postBooking(
    { showId: 1, seatIds: [1, 3], totalAmountCents: 1 },
    authA()
  );
  assert.equal(status, 201);
  assert.equal(body.data.status, 'pending');
  assert.equal(body.data.totalAmountCents, 62500);
  assert.equal(body.data.show.id, 1);
  assert.deepEqual(
    body.data.seats.map((seat) => [seat.id, seat.priceCents]),
    [
      [1, 25000],
      [3, 37500],
    ]
  );
  const expiresInMs = new Date(body.data.expiresAt) - Date.now();
  assert.ok(expiresInMs > 9 * 60 * 1000 && expiresInMs <= 10 * 60 * 1000);
});

test('POST /api/bookings rejects invalid seat selections with 400', async () => {
  const cases = [
    { showId: 1, seatIds: [2, 2] }, // duplicates
    { showId: 1, seatIds: [] }, // empty
    { showId: 1 }, // missing
    { showId: 1, seatIds: 'E5' }, // not an array
    { showId: 1, seatIds: [1.5] }, // non-integer
    { showId: 1, seatIds: [-1] }, // negative
    { showId: 1, seatIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }, // too many
    { seatIds: [2] }, // missing showId
    { showId: 'abc', seatIds: [2] }, // bad showId
  ];
  for (const body of cases) {
    const res = await postBooking(body, authA());
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof res.body.error.message, 'string');
  }
});

test('POST /api/bookings returns 404 for an unknown show', async () => {
  const { status, body } = await postBooking(
    { showId: 999, seatIds: [2] },
    authA()
  );
  assert.equal(status, 404);
  assert.match(body.error.message, /Show 999 not found/);
});

test('POST /api/bookings rejects a show that already started', async () => {
  const { status, body } = await postBooking(
    { showId: 2, seatIds: [2] },
    authA()
  );
  assert.equal(status, 400);
  assert.match(body.error.message, /already started/);
});

test('POST /api/bookings rejects unknown seats and seats from another screen', async () => {
  const unknown = await postBooking({ showId: 1, seatIds: [999] }, authA());
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error.message, /do not exist/);

  const wrongScreen = await postBooking(
    { showId: 1, seatIds: [100] },
    authA()
  );
  assert.equal(wrongScreen.status, 400);
  assert.match(wrongScreen.body.error.message, /do not belong to this show/);
});

test('booking an already-held seat returns 409 and holds nothing', async () => {
  // Seat 1 is held by user A's pending booking from the earlier test.
  const clash = await postBooking({ showId: 1, seatIds: [1, 2] }, authB());
  assert.equal(clash.status, 409);
  assert.match(clash.body.error.message, /already booked/);

  // The free seat 2 from that failed request must not be held:
  // user B can book it on its own.
  const ok = await postBooking({ showId: 1, seatIds: [2] }, authB());
  assert.equal(ok.status, 201);
});

test('confirm flow: pending -> confirmed, and confirming again is idempotent', async () => {
  const created = await postBooking({ showId: 1, seatIds: [4] }, authA());
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  const confirmed = await request('POST', `/api/bookings/${id}/confirm`, {
    headers: authA(),
  });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.data.status, 'confirmed');
  assert.equal(confirmed.body.data.expiresAt, null);

  const again = await request('POST', `/api/bookings/${id}/confirm`, {
    headers: authA(),
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.status, 'confirmed');
});

test('confirming an expired hold returns 410 and frees the seat', async () => {
  const created = await postBooking({ showId: 1, seatIds: [5] }, authA());
  const id = created.body.data.id;
  fakeBookingRepository._forceExpire(id);

  const confirmed = await request('POST', `/api/bookings/${id}/confirm`, {
    headers: authA(),
  });
  assert.equal(confirmed.status, 410);
  assert.match(confirmed.body.error.message, /hold has expired/);

  // Seat 5 is free again for another user.
  const rebooked = await postBooking({ showId: 1, seatIds: [5] }, authB());
  assert.equal(rebooked.status, 201);
});

test('cancel frees seats, is idempotent, and cancelled bookings cannot confirm', async () => {
  const created = await postBooking({ showId: 1, seatIds: [6] }, authA());
  const id = created.body.data.id;

  const cancelled = await request('POST', `/api/bookings/${id}/cancel`, {
    headers: authA(),
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'cancelled');

  const again = await request('POST', `/api/bookings/${id}/cancel`, {
    headers: authA(),
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.status, 'cancelled');

  const confirm = await request('POST', `/api/bookings/${id}/confirm`, {
    headers: authA(),
  });
  assert.equal(confirm.status, 409);

  // Seat 6 can be booked again by someone else.
  const rebooked = await postBooking({ showId: 1, seatIds: [6] }, authB());
  assert.equal(rebooked.status, 201);
});

test('cancelling an expired booking returns 409', async () => {
  const created = await postBooking({ showId: 3, seatIds: [100] }, authA());
  assert.equal(created.status, 201);
  fakeBookingRepository._forceExpire(created.body.data.id);

  const cancelled = await request(
    'POST',
    `/api/bookings/${created.body.data.id}/cancel`,
    { headers: authA() }
  );
  assert.equal(cancelled.status, 409);
  assert.match(cancelled.body.error.message, /already expired/);
});

test('list and detail are owner-only; other users get 404', async () => {
  const listA = await request('GET', '/api/bookings', { headers: authA() });
  assert.equal(listA.status, 200);
  assert.ok(listA.body.meta.count >= 3);
  // Newest first.
  const ids = listA.body.data.map((booking) => booking.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => b - a));

  const ownId = listA.body.data[0].id;
  const detail = await request('GET', `/api/bookings/${ownId}`, {
    headers: authA(),
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.id, ownId);

  // User B must not see, confirm, or cancel user A's booking.
  for (const [method, path] of [
    ['GET', `/api/bookings/${ownId}`],
    ['POST', `/api/bookings/${ownId}/confirm`],
    ['POST', `/api/bookings/${ownId}/cancel`],
  ]) {
    const res = await request(method, path, { headers: authB() });
    assert.equal(res.status, 404, `${method} ${path}`);
  }

  const listB = await request('GET', '/api/bookings', { headers: authB() });
  assert.ok(
    listB.body.data.every((booking) => booking.id !== ownId),
    "user B's list must not contain user A's booking"
  );
});

test('expired holds show as expired in the booking list (lazy expiry)', async () => {
  const created = await postBooking({ showId: 3, seatIds: [100] }, authB());
  assert.equal(created.status, 201);
  fakeBookingRepository._forceExpire(created.body.data.id);

  const list = await request('GET', '/api/bookings', { headers: authB() });
  const booking = list.body.data.find((b) => b.id === created.body.data.id);
  assert.equal(booking.status, 'expired');
});

test('invalid booking id returns 400, unknown booking returns 404', async () => {
  assert.equal(
    (await request('GET', '/api/bookings/abc', { headers: authA() })).status,
    400
  );
  assert.equal(
    (await request('GET', '/api/bookings/9999', { headers: authA() })).status,
    404
  );
});
