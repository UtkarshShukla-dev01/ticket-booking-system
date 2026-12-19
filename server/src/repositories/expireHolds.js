'use strict';

/**
 * Lazy hold expiry, shared by the catalogue and booking repositories.
 *
 * A pending booking holds its seats only until expires_at. Instead of
 * running a background job that sweeps expired holds on a timer, we
 * expire them at the moment someone looks: before reading a seat map,
 * before creating a booking, and before reading/confirming/cancelling
 * a user's bookings. Flipping the status to 'expired' fires the
 * database trigger that sets booking_seats.is_active = false, which
 * frees the seats immediately.
 *
 * Trade-off: an expired hold's row stays 'pending' in the database
 * until the next relevant request touches it, so raw table state can
 * lag reality. In exchange there is no extra worker process, cron
 * job, or queue to run and monitor — a good fit for this scale. If
 * the app grew, a periodic sweeper could be added alongside; the
 * lazy path would still be correct.
 *
 * `db` can be the pool or a transaction client — both expose query().
 * Filters are optional: pass showId and/or userId to scope the sweep.
 */
async function expireStaleHolds(db, { showId = null, userId = null } = {}) {
  const { rowCount } = await db.query(
    `UPDATE bookings
        SET status = 'expired'
      WHERE status = 'pending'
        AND expires_at IS NOT NULL
        AND expires_at <= now()
        AND ($1::bigint IS NULL OR show_id = $1)
        AND ($2::bigint IS NULL OR user_id = $2)`,
    [showId, userId]
  );
  return rowCount;
}

module.exports = { expireStaleHolds };
