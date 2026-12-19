'use strict';

/**
 * All SQL for the public catalogue (movies, shows, seats) lives here.
 * Routes call these functions and never write SQL themselves, which
 * keeps the HTTP layer thin and lets tests stub this object instead
 * of needing a live database.
 *
 * Every value coming from a request is passed as a query parameter
 * ($1, $2, ...), never string-concatenated into SQL. That is what
 * prevents SQL injection.
 */

const { expireStaleHolds } = require('./expireHolds');

function mapMovieRow(row) {
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description,
    durationMinutes: row.duration_minutes,
    language: row.language,
    genre: row.genre,
    posterUrl: row.poster_url,
    releaseDate: row.release_date,
  };
}

function mapShowRow(row) {
  return {
    id: Number(row.id),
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
  };
}

function mapSeatRow(row) {
  return {
    id: Number(row.id),
    row: row.row_label,
    number: row.seat_number,
    type: row.seat_type,
    status: row.status, // 'available' | 'booked'
  };
}

const SHOW_SELECT = `
  SELECT sh.id,
         sh.starts_at,
         sh.base_price_cents,
         m.id AS movie_id,
         m.title AS movie_title,
         m.duration_minutes,
         m.language,
         m.genre,
         m.poster_url,
         sc.id AS screen_id,
         sc.name AS screen_name
    FROM shows sh
    JOIN movies m ON m.id = sh.movie_id
    JOIN screens sc ON sc.id = sh.screen_id
`;

function createCatalogRepository(pool) {
  return {
    async listMovies() {
      const { rows } = await pool.query(
        `SELECT id, title, description, duration_minutes, language, genre,
                poster_url, release_date::text AS release_date
           FROM movies
          ORDER BY release_date DESC NULLS LAST, title ASC`
      );
      return rows.map(mapMovieRow);
    },

    async listUpcomingShows({ movieId = null, limit = 50 } = {}) {
      const { rows } = await pool.query(
        `${SHOW_SELECT}
          WHERE sh.starts_at > now()
            AND ($1::bigint IS NULL OR sh.movie_id = $1)
          ORDER BY sh.starts_at ASC
          LIMIT $2`,
        [movieId, limit]
      );
      return rows.map(mapShowRow);
    },

    async getShowById(showId) {
      const { rows } = await pool.query(
        `${SHOW_SELECT} WHERE sh.id = $1`,
        [showId]
      );
      return rows.length ? mapShowRow(rows[0]) : null;
    },

    /**
     * Seat map for one show. A seat is 'booked' when an active
     * booking_seats row exists for this show — that covers both
     * confirmed bookings and pending holds. Expired holds are
     * swept first (lazy expiry, see expireHolds.js) so their seats
     * show as available again.
     * Returns null when the show does not exist.
     */
    async getShowSeats(showId) {
      const show = await this.getShowById(showId);
      if (!show) return null;

      await expireStaleHolds(pool, { showId });

      const { rows } = await pool.query(
        `SELECT st.id,
                st.row_label,
                st.seat_number,
                st.seat_type,
                CASE WHEN bs.seat_id IS NULL THEN 'available'
                     ELSE 'booked' END AS status
           FROM seats st
           LEFT JOIN booking_seats bs
             ON bs.seat_id = st.id
            AND bs.show_id = $1
            AND bs.is_active
          WHERE st.screen_id = $2
          ORDER BY st.row_label ASC, st.seat_number ASC`,
        [showId, show.screen.id]
      );
      return rows.map(mapSeatRow);
    },
  };
}

module.exports = { createCatalogRepository, mapMovieRow, mapShowRow, mapSeatRow };
