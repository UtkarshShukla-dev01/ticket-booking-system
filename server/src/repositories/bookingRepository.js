'use strict';

/**
 * All SQL for bookings lives here (same pattern as the catalogue
 * and user repositories). Parameterized queries only.
 *
 * Booking creation runs in ONE database transaction:
 *   1. expire stale holds for the show (frees their seats),
 *   2. load the show and check it exists and has not started,
 *   3. load the requested seats and check they belong to the
 *      show's screen,
 *   4. compute prices on the server (never from the client),
 *   5. insert the booking as 'pending' with a hold expiry, plus
 *      one booking_seats row per seat.
 * If any seat is already actively booked, the partial unique index
 * on booking_seats (show_id, seat_id) WHERE is_active makes the
 * insert fail with PostgreSQL error 23505; the whole transaction
 * rolls back (no half-created booking) and the caller gets a 409.
 * That database-level guard is what makes double-booking impossible
 * even when two requests race — app-level "check then insert" alone
 * would have a race window between the check and the insert.
 *
 * Domain failures (unknown show, seat taken, expired hold, ...)
 * are thrown as HttpError with the status the API should return.
 * Ownership is enforced in SQL (WHERE user_id = $n), so another
 * user's booking simply looks like it does not exist: 404, with no
 * leak that the booking is real.
 */

const { HttpError } = require('../utils/httpError');
const { priceForSeat } = require('../utils/bookingRules');
const { expireStaleHolds } = require('./expireHolds');

function mapBookingRow(row) {
  return {
    id: Number(row.id),
    status: row.status,
    totalAmountCents: row.total_amount_cents,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    show: {
      id: Number(row.show_id),
      startsAt: row.starts_at,
      basePriceCents: row.base_price_cents,
      movie: {
        id: Number(row.movie_id),
        title: row.movie_title,
        durationMinutes: row.duration_minutes,
        language: row.language,
        genre: row.genre,
        posterUrl: row.poster_url,
      },
      screen: {
        id: Number(row.screen_id),
        name: row.screen_name,
      },
    },
    // json_agg returns null when a booking somehow has no seats.
    seats: (row.seats || []).map((seat) => ({
      id: Number(seat.id),
      row: seat.row,
      number: seat.number,
      type: seat.type,
      priceCents: seat.priceCents,
    })),
  };
}

const BOOKING_SELECT = `
  SELECT b.id,
         b.status,
         b.total_amount_cents,
         b.expires_at,
         b.created_at,
         b.updated_at,
         sh.id AS show_id,
         sh.starts_at,
         sh.base_price_cents,
         m.id AS movie_id,
         m.title AS movie_title,
         m.duration_minutes,
         m.language,
         m.genre,
         m.poster_url,
         sc.id AS screen_id,
         sc.name AS screen_name,
         seat_list.seats
    FROM bookings b
    JOIN shows sh ON sh.id = b.show_id
    JOIN movies m ON m.id = sh.movie_id
    JOIN screens sc ON sc.id = sh.screen_id
    LEFT JOIN LATERAL (
      SELECT json_agg(
               json_build_object(
                 'id', st.id,
                 'row', st.row_label,
                 'number', st.seat_number,
                 'type', st.seat_type,
                 'priceCents', bs.price_cents
               )
               ORDER BY st.row_label ASC, st.seat_number ASC
             ) AS seats
        FROM booking_seats bs
        JOIN seats st ON st.id = bs.seat_id
       WHERE bs.booking_id = b.id
    ) seat_list ON TRUE
`;

/** Fetch one booking detail owned by userId, or null. */
async function fetchOwnedBooking(db, bookingId, userId) {
  const { rows } = await db.query(
    `${BOOKING_SELECT} WHERE b.id = $1 AND b.user_id = $2`,
    [bookingId, userId]
  );
  return rows.length ? mapBookingRow(rows[0]) : null;
}

/**
 * Run fn inside a transaction on a dedicated pool client.
 * Commits on success, rolls back on any throw, always releases
 * the client back to the pool.
 */
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function createBookingRepository(pool) {
  return {
    /**
     * Create a pending booking holding the requested seats until
     * now + holdMinutes. Returns the booking detail.
     * Throws HttpError: 404 unknown show, 400 show already started /
     * unknown seat / seat from another screen, 409 seat taken.
     */
    async createBooking({ userId, showId, seatIds, holdMinutes }) {
      return withTransaction(pool, async (client) => {
        // Free seats held by expired pending bookings for this show
        // before trying to claim seats ourselves.
        await expireStaleHolds(client, { showId });

        const showResult = await client.query(
          `SELECT id, screen_id, starts_at, base_price_cents,
                  (starts_at <= now()) AS has_started
             FROM shows
            WHERE id = $1`,
          [showId]
        );
        if (!showResult.rows.length) {
          throw new HttpError(404, `Show ${showId} not found`);
        }
        const show = showResult.rows[0];
        if (show.has_started) {
          throw new HttpError(400, 'This show has already started');
        }

        const seatResult = await client.query(
          `SELECT id, screen_id, seat_type
             FROM seats
            WHERE id = ANY($1::bigint[])`,
          [seatIds]
        );
        if (seatResult.rows.length !== seatIds.length) {
          throw new HttpError(400, 'One or more selected seats do not exist');
        }
        const seatsById = new Map(
          seatResult.rows.map((seat) => [Number(seat.id), seat])
        );
        for (const seatId of seatIds) {
          if (Number(seatsById.get(seatId).screen_id) !== Number(show.screen_id)) {
            throw new HttpError(
              400,
              'One or more selected seats do not belong to this show'
            );
          }
        }

        // Server-side pricing: the client sent only seat ids.
        const pricedSeats = seatIds.map((seatId) => ({
          seatId,
          priceCents: priceForSeat(
            show.base_price_cents,
            seatsById.get(seatId).seat_type
          ),
        }));
        const totalAmountCents = pricedSeats.reduce(
          (sum, seat) => sum + seat.priceCents,
          0
        );

        const bookingResult = await client.query(
          `INSERT INTO bookings
             (user_id, show_id, status, total_amount_cents, expires_at)
           VALUES ($1, $2, 'pending', $3,
                   now() + make_interval(mins => $4))
           RETURNING id`,
          [userId, showId, totalAmountCents, holdMinutes]
        );
        const bookingId = bookingResult.rows[0].id;

        try {
          for (const seat of pricedSeats) {
            await client.query(
              `INSERT INTO booking_seats
                 (booking_id, show_id, seat_id, price_cents)
               VALUES ($1, $2, $3, $4)`,
              [bookingId, showId, seat.seatId, seat.priceCents]
            );
          }
        } catch (err) {
          // Unique violation from the one-active-booking-per-seat
          // index: someone else holds one of these seats. Rolling
          // back (handled by withTransaction) removes the booking
          // row too, so no partial hold is left behind.
          if (err && err.code === '23505') {
            throw new HttpError(
              409,
              'One or more selected seats are already booked for this show'
            );
          }
          throw err;
        }

        return fetchOwnedBooking(client, bookingId, userId);
      });
    },

    /** Current user's bookings, newest first. Expires stale holds first. */
    async listBookingsForUser(userId, { limit = 50 } = {}) {
      await expireStaleHolds(pool, { userId });
      const { rows } = await pool.query(
        `${BOOKING_SELECT}
          WHERE b.user_id = $1
          ORDER BY b.created_at DESC, b.id DESC
          LIMIT $2`,
        [userId, limit]
      );
      return rows.map(mapBookingRow);
    },

    /** One booking owned by the user, or null (404 at the route). */
    async getBookingForUser(bookingId, userId) {
      await expireStaleHolds(pool, { userId });
      return fetchOwnedBooking(pool, bookingId, userId);
    },

    /**
     * Confirm a pending booking. NOTE: real payment integration is
     * Phase 5 — confirming currently simulates a successful payment
     * and will be gated by the payment result later.
     * Idempotent: confirming an already-confirmed booking returns it
     * unchanged. Expired hold -> 410. Cancelled -> 409.
     * Another user's booking -> 404.
     */
    async confirmBooking(bookingId, userId) {
      await expireStaleHolds(pool, { userId });
      return withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `SELECT b.status,
                  (b.expires_at IS NOT NULL AND b.expires_at <= now())
                    AS hold_expired,
                  (sh.starts_at <= now()) AS show_started
             FROM bookings b
             JOIN shows sh ON sh.id = b.show_id
            WHERE b.id = $1 AND b.user_id = $2
            FOR UPDATE OF b`,
          [bookingId, userId]
        );
        if (!rows.length) {
          throw new HttpError(404, `Booking ${bookingId} not found`);
        }
        const booking = rows[0];

        if (booking.status === 'confirmed') {
          return fetchOwnedBooking(client, bookingId, userId);
        }
        if (booking.status === 'cancelled') {
          throw new HttpError(409, 'This booking has been cancelled');
        }
        if (booking.status === 'expired' || booking.hold_expired) {
          // Mark it expired if the lazy sweep has not run yet. We
          // return a marker instead of throwing so the transaction
          // commits this update; the 410 is thrown after commit.
          await client.query(
            `UPDATE bookings SET status = 'expired'
              WHERE id = $1 AND status = 'pending'`,
            [bookingId]
          );
          return { holdExpired: true };
        }
        if (booking.show_started) {
          throw new HttpError(409, 'This show has already started');
        }

        await client.query(
          `UPDATE bookings
              SET status = 'confirmed', expires_at = NULL
            WHERE id = $1`,
          [bookingId]
        );
        return fetchOwnedBooking(client, bookingId, userId);
      }).then((result) => {
        if (result && result.holdExpired) {
          throw new HttpError(
            410,
            'This booking hold has expired and its seats were released'
          );
        }
        return result;
      });
    },

    /**
     * Cancel a pending or confirmed booking; the database trigger
     * frees its seats. Idempotent for already-cancelled bookings.
     * Expired -> 409, show already started -> 409,
     * another user's booking -> 404.
     */
    async cancelBooking(bookingId, userId) {
      await expireStaleHolds(pool, { userId });
      return withTransaction(pool, async (client) => {
        const { rows } = await client.query(
          `SELECT b.status,
                  (sh.starts_at <= now()) AS show_started
             FROM bookings b
             JOIN shows sh ON sh.id = b.show_id
            WHERE b.id = $1 AND b.user_id = $2
            FOR UPDATE OF b`,
          [bookingId, userId]
        );
        if (!rows.length) {
          throw new HttpError(404, `Booking ${bookingId} not found`);
        }
        const booking = rows[0];

        if (booking.status === 'cancelled') {
          return fetchOwnedBooking(client, bookingId, userId);
        }
        if (booking.status === 'expired') {
          throw new HttpError(409, 'This booking has already expired');
        }
        if (booking.show_started) {
          throw new HttpError(
            409,
            'Cannot cancel a booking for a show that has already started'
          );
        }

        await client.query(
          `UPDATE bookings
              SET status = 'cancelled', expires_at = NULL
            WHERE id = $1`,
          [bookingId]
        );
        return fetchOwnedBooking(client, bookingId, userId);
      });
    },
  };
}

// withTransaction/fetchOwnedBooking are exported for the payment
// repository, which must update payments + bookings atomically and
// return the same booking detail shape.
module.exports = {
  createBookingRepository,
  mapBookingRow,
  withTransaction,
  fetchOwnedBooking,
};
