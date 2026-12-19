-- Ticket Booking System — demo seed data (Phase 1)
--
-- Safe to re-run any time (the production server does so on every
-- start when RUN_DB_SETUP=true): movies, screen and seats use
-- ON CONFLICT DO NOTHING, and shows are created for fixed times
-- tomorrow relative to the run date, so re-running does not duplicate
-- them. Running it again on a later day adds that day's upcoming shows,
-- which is handy for demos. All titles/people here are fictional.

INSERT INTO movies (title, description, duration_minutes, language, genre, release_date)
VALUES
    ('The Last Metro', 'A night-shift driver finds a passenger who should not exist.', 118, 'Hindi', 'Thriller', '2026-01-15'),
    ('Monsoon Letters', 'Two strangers exchange letters through one rainy season in Pune.', 132, 'Hindi', 'Romance', '2026-02-20'),
    ('Orbit Nine', 'A small crew races to repair a failing space station.', 145, 'English', 'Sci-Fi', '2026-03-10')
ON CONFLICT (title, release_date) DO NOTHING;

INSERT INTO screens (name, total_rows, seats_per_row)
VALUES ('Screen 1', 8, 10)
ON CONFLICT (name) DO NOTHING;

-- Seat layout for Screen 1: rows A-H, 10 seats per row.
-- The back two rows (G, H) are premium.
INSERT INTO seats (screen_id, row_label, seat_number, seat_type)
SELECT s.id,
       chr(64 + r.row_num),          -- 1 -> 'A', 2 -> 'B', ...
       n.seat_num,
       CASE WHEN r.row_num >= 7 THEN 'premium' ELSE 'standard' END
  FROM screens s
 CROSS JOIN generate_series(1, 8) AS r(row_num)
 CROSS JOIN generate_series(1, 10) AS n(seat_num)
 WHERE s.name = 'Screen 1'
ON CONFLICT (screen_id, row_label, seat_number) DO NOTHING;

-- Tomorrow's shows: each demo movie gets one showtime on Screen 1.
-- Prices are in paise: 25000 = Rs 250.00.
WITH ranked_movies AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY release_date) AS rn
      FROM movies
     WHERE title IN ('The Last Metro', 'Monsoon Letters', 'Orbit Nine')
),
show_plan AS (
    SELECT rm.id AS movie_id,
           (date_trunc('day', now()) + INTERVAL '1 day'
              + (rm.rn * INTERVAL '4 hours') + INTERVAL '6 hours') AS starts_at,
           25000 AS base_price_cents
      FROM ranked_movies rm
)
INSERT INTO shows (movie_id, screen_id, starts_at, base_price_cents)
SELECT sp.movie_id, s.id, sp.starts_at, sp.base_price_cents
  FROM show_plan sp
 CROSS JOIN screens s
 WHERE s.name = 'Screen 1'
ON CONFLICT (screen_id, starts_at) DO NOTHING;

-- One demo customer with two confirmed seats (E5, E6) at the earliest
-- upcoming show, so the seat-map endpoint shows booked seats too.
-- Demo login: demo@example.com / Demo@1234
-- The stored value is a bcrypt hash (cost 12) of that password —
-- the same format the register endpoint produces. Re-running the
-- seed resets the demo account to this documented password.
INSERT INTO users (name, email, password_hash, role)
VALUES ('Demo User', 'demo@example.com',
        '$2b$12$xkkAltqMT2wMh3vLBdfZxuskW9h9TqLMIe9CqIgqgyK1bQpb2naCW',
        'customer')
ON CONFLICT (email) DO UPDATE
    SET name = EXCLUDED.name,
        password_hash = EXCLUDED.password_hash,
        role = EXCLUDED.role;

WITH demo_user AS (
    SELECT id FROM users WHERE email = 'demo@example.com'
),
next_show AS (
    SELECT id, screen_id, base_price_cents
      FROM shows
     WHERE starts_at > now()
     ORDER BY starts_at
     LIMIT 1
),
new_booking AS (
    INSERT INTO bookings (user_id, show_id, status, total_amount_cents)
    SELECT du.id, ns.id, 'confirmed', ns.base_price_cents * 2
      FROM demo_user du
     CROSS JOIN next_show ns
     WHERE NOT EXISTS (
               SELECT 1 FROM bookings b
                WHERE b.user_id = du.id
                  AND b.show_id = ns.id
                  AND b.status = 'confirmed'
           )
       -- Skip if a real user already holds E5/E6 for this show, so
       -- re-seeding on restart can never fail or steal their seats.
       AND NOT EXISTS (
               SELECT 1 FROM booking_seats bs
                 JOIN seats st ON st.id = bs.seat_id
                WHERE bs.show_id = ns.id
                  AND bs.is_active
                  AND st.row_label = 'E'
                  AND st.seat_number IN (5, 6)
           )
    RETURNING id, show_id
),
target_booking AS (
    SELECT id, show_id FROM new_booking
    UNION
    SELECT b.id, b.show_id
      FROM bookings b
      JOIN demo_user du ON du.id = b.user_id
      JOIN next_show ns ON ns.id = b.show_id
     WHERE b.status = 'confirmed'
)
INSERT INTO booking_seats (booking_id, show_id, seat_id, price_cents)
SELECT tb.id, tb.show_id, st.id, ns.base_price_cents
  FROM target_booking tb
  JOIN next_show ns ON ns.id = tb.show_id
  JOIN seats st
    ON st.screen_id = ns.screen_id
   AND st.row_label = 'E'
   AND st.seat_number IN (5, 6)
   AND NOT EXISTS (
           SELECT 1 FROM booking_seats taken
            WHERE taken.show_id = tb.show_id
              AND taken.seat_id = st.id
              AND taken.is_active
              AND taken.booking_id <> tb.id
       )
ON CONFLICT (booking_id, seat_id) DO NOTHING;
