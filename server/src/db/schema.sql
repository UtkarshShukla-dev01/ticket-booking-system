-- Ticket Booking System — PostgreSQL schema (Phases 1-3)
--
-- Design notes:
-- * Money is stored as integer minor units (paise/cents), never floats,
--   so prices and totals cannot pick up floating-point rounding errors.
-- * Double-booking is prevented in the database itself, not just in app
--   code: a partial unique index allows only ONE active booking_seats row
--   per (show, seat). Even if two requests race, PostgreSQL rejects the
--   second insert. `is_active` is kept in sync with the parent booking's
--   status by triggers, so cancelling/expiring a booking frees its seats.

CREATE TABLE IF NOT EXISTS users (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'customer'
                  CHECK (role IN ('customer', 'admin')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS movies (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title            TEXT NOT NULL,
    description      TEXT,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    language         TEXT,
    genre            TEXT,
    poster_url       TEXT,
    release_date     DATE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (title, release_date)
);

CREATE TABLE IF NOT EXISTS screens (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          TEXT NOT NULL UNIQUE,
    total_rows    INTEGER NOT NULL CHECK (total_rows > 0),
    seats_per_row INTEGER NOT NULL CHECK (seats_per_row > 0),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS seats (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    screen_id   BIGINT NOT NULL REFERENCES screens (id) ON DELETE CASCADE,
    row_label   TEXT NOT NULL,
    seat_number INTEGER NOT NULL CHECK (seat_number > 0),
    seat_type   TEXT NOT NULL DEFAULT 'standard'
                CHECK (seat_type IN ('standard', 'premium')),
    UNIQUE (screen_id, row_label, seat_number)
);

CREATE TABLE IF NOT EXISTS shows (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    movie_id         BIGINT NOT NULL REFERENCES movies (id) ON DELETE CASCADE,
    screen_id        BIGINT NOT NULL REFERENCES screens (id) ON DELETE CASCADE,
    starts_at        TIMESTAMPTZ NOT NULL,
    base_price_cents INTEGER NOT NULL CHECK (base_price_cents >= 0),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- One screen cannot start two shows at the exact same time.
    UNIQUE (screen_id, starts_at)
);

CREATE TABLE IF NOT EXISTS bookings (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id            BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    show_id            BIGINT NOT NULL REFERENCES shows (id) ON DELETE CASCADE,
    status             TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired')),
    total_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_amount_cents >= 0),
    -- Pending bookings hold their seats only until this time (Phase 3).
    expires_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Lets booking_seats reference (booking, show) together, so a seat row
    -- can never point at a different show than its booking.
    UNIQUE (id, show_id)
);

CREATE TABLE IF NOT EXISTS booking_seats (
    booking_id  BIGINT NOT NULL,
    show_id     BIGINT NOT NULL,
    seat_id     BIGINT NOT NULL REFERENCES seats (id) ON DELETE CASCADE,
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
    -- True while the parent booking is pending/confirmed. Maintained by
    -- the triggers below; app code should not set this directly.
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (booking_id, seat_id),
    FOREIGN KEY (booking_id, show_id)
        REFERENCES bookings (id, show_id) ON DELETE CASCADE
);

-- The double-booking guard: at most one ACTIVE row per seat per show.
CREATE UNIQUE INDEX IF NOT EXISTS booking_seats_one_active_per_show_seat
    ON booking_seats (show_id, seat_id)
    WHERE is_active;

CREATE TABLE IF NOT EXISTS payments (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_id          BIGINT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
    -- 'razorpay' for real (test-mode) payments, 'mock' for the
    -- built-in demo gateway when no Razorpay keys are configured
    -- ('simulated' rows are historical, from before the mock gateway).
    provider            TEXT NOT NULL,
    -- Razorpay order id (order_...) created before checkout opens.
    provider_order_id   TEXT,
    -- Razorpay payment id (pay_...) after a successful checkout, or a
    -- generated mock_pay_... id for mock-gateway payments.
    provider_payment_id TEXT UNIQUE,
    amount_cents        INTEGER NOT NULL CHECK (amount_cents >= 0),
    currency            TEXT NOT NULL DEFAULT 'INR',
    status              TEXT NOT NULL DEFAULT 'created'
                        CHECK (status IN ('created', 'paid', 'failed', 'refunded')),
    -- Mock gateway attempt details. NEVER store a full card number
    -- or CVV: method + last 4 digits only.
    method              TEXT CHECK (method IN ('card', 'upi')),
    card_last4          TEXT,
    failure_reason      TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Phase 5 columns for databases created before payments existed.
-- ADD COLUMN IF NOT EXISTS keeps schema.sql safely re-runnable
-- (it runs on every production startup via RUN_DB_SETUP).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_order_id TEXT;
ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'INR';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS method TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS card_last4 TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS failure_reason TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_order_id_unique
    ON payments (provider_order_id)
    WHERE provider_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS shows_starts_at_idx ON shows (starts_at);
CREATE INDEX IF NOT EXISTS shows_movie_id_idx ON shows (movie_id);
CREATE INDEX IF NOT EXISTS seats_screen_id_idx ON seats (screen_id);
CREATE INDEX IF NOT EXISTS bookings_user_id_idx ON bookings (user_id);
CREATE INDEX IF NOT EXISTS bookings_show_id_idx ON bookings (show_id);
-- Supports the lazy hold-expiry sweep, which only ever looks at
-- pending bookings past their expires_at.
CREATE INDEX IF NOT EXISTS bookings_pending_expiry_idx
    ON bookings (expires_at)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS payments_booking_id_idx ON payments (booking_id);

-- Keep updated_at honest on every UPDATE.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_set_updated_at ON users;
CREATE TRIGGER users_set_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS bookings_set_updated_at ON bookings;
CREATE TRIGGER bookings_set_updated_at
    BEFORE UPDATE ON bookings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS payments_set_updated_at ON payments;
CREATE TRIGGER payments_set_updated_at
    BEFORE UPDATE ON payments
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Sync booking_seats.is_active with the parent booking's status.
-- A seat is "held" while its booking is pending or confirmed, and is
-- freed automatically when the booking is cancelled or expires.
CREATE OR REPLACE FUNCTION sync_booking_seat_active_on_insert()
RETURNS TRIGGER AS $$
BEGIN
    SELECT (status IN ('pending', 'confirmed'))
      INTO NEW.is_active
      FROM bookings
     WHERE id = NEW.booking_id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS booking_seats_sync_active_insert ON booking_seats;
CREATE TRIGGER booking_seats_sync_active_insert
    BEFORE INSERT ON booking_seats
    FOR EACH ROW EXECUTE FUNCTION sync_booking_seat_active_on_insert();

CREATE OR REPLACE FUNCTION sync_booking_seats_active_on_booking_update()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        UPDATE booking_seats
           SET is_active = (NEW.status IN ('pending', 'confirmed'))
         WHERE booking_id = NEW.id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS bookings_sync_seats_active ON bookings;
CREATE TRIGGER bookings_sync_seats_active
    AFTER UPDATE OF status ON bookings
    FOR EACH ROW EXECUTE FUNCTION sync_booking_seats_active_on_booking_update();
