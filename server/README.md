# Ticket Booking API (server)

Node.js + Express + PostgreSQL backend for the ticket booking system.
Phase 1 is the read-only catalogue (movies, upcoming shows, seat maps);
Phase 2 adds authentication (register / login / current user);
Phase 3 adds the booking core (seat holds with expiry, confirm,
cancel, booking history); Phase 5 adds payments (built-in mock gateway,
Razorpay test-mode integration ready). See [../docs/ROADMAP.md](../docs/ROADMAP.md).

## Local setup

You need Node.js 20+ and Docker (for Postgres), or any PostgreSQL you
already run.

```bash
# 1. From the repo root: start Postgres
docker compose up -d

# 2. Install dependencies and configure environment
cd server
npm install
cp .env.example .env        # defaults match docker-compose.yml

# 3. Create tables and load demo data
npm run db:init
npm run db:seed

# 4. Start the API (auto-restarts on file changes)
npm run dev
```

The API listens on `http://localhost:4000` by default (`PORT` in `.env`).

Environment variables (see `.env.example`): `PORT`, `DATABASE_URL`,
`CORS_ORIGIN`, `JWT_SECRET` (long random value used to sign login
tokens — required in production; local dev falls back to an insecure
default if unset), `JWT_EXPIRES_IN` (token lifetime, default `7d`),
and `BOOKING_HOLD_MINUTES` (how long a pending booking holds its
seats, default `10`, max `60`).

No Docker? Point `DATABASE_URL` in `.env` at any PostgreSQL database
you control, then run the same `db:init` / `db:seed` / `dev` steps.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Start with auto-restart (`node --watch`) |
| `npm start` | Start once (production-style) |
| `npm test` | Run API + unit tests (no database needed) |
| `npm run db:init` | Apply `src/db/schema.sql` |
| `npm run db:seed` | Apply `src/db/seed.sql` (demo data, safe to re-run) |

## Endpoints

All responses are JSON. Success: `{ "data": ... }` (lists also include
`"meta": { "count": n }`). Errors: `{ "error": { "message": "..." } }`
with a matching HTTP status (400 validation, 404 not found, 500 server).

Prices are integer minor units: `25000` means ₹250.00.

### `GET /health`

```json
{ "data": { "status": "ok" } }
```

### `GET /api/movies`

```json
{
  "data": [
    {
      "id": 1,
      "title": "The Last Metro",
      "description": "A night-shift driver finds a passenger who should not exist.",
      "durationMinutes": 118,
      "language": "Hindi",
      "genre": "Thriller",
      "posterUrl": null,
      "releaseDate": "2026-01-15"
    }
  ],
  "meta": { "count": 3 }
}
```

### `GET /api/shows?movieId=1&limit=10`

Upcoming shows only, soonest first. `movieId` and `limit` are optional;
`limit` defaults to 50 and is capped at 100.

```json
{
  "data": [
    {
      "id": 1,
      "startsAt": "2026-12-21T10:00:00.000Z",
      "basePriceCents": 25000,
      "movie": { "id": 1, "title": "The Last Metro", "durationMinutes": 118 },
      "screen": { "id": 1, "name": "Screen 1" }
    }
  ],
  "meta": { "count": 1 }
}
```

### `GET /api/shows/:id`

Same show object as above, or `404` if the show does not exist.

### `GET /api/shows/:id/seats`

Seat map for the show's screen. A seat is `"booked"` when an active
(pending or confirmed) booking holds it, otherwise `"available"`.
Expired pending holds are swept before the map is read, so their
seats show as available again. The seed data books seats E5 and E6
at the earliest show.

```json
{
  "data": {
    "showId": 1,
    "seats": [
      { "id": 1, "row": "A", "number": 1, "type": "standard", "status": "available" },
      { "id": 45, "row": "E", "number": 5, "type": "standard", "status": "booked" }
    ],
    "summary": { "total": 80, "available": 78, "booked": 2 }
  }
}
```

### `POST /api/auth/register`

Body: `{ "name": "...", "email": "...", "password": "..." }`
(password at least 8 characters; email is trimmed and lowercased).
Returns `201` with the user and a JWT. Duplicate email returns `409`.

```json
{
  "data": {
    "user": { "id": 1, "name": "Your Name", "email": "you@example.com", "role": "customer" },
    "token": "eyJhbGciOi..."
  }
}
```

### `POST /api/auth/login`

Body: `{ "email": "...", "password": "..." }`. Returns `200` with the
same `{ user, token }` shape. Wrong password and unknown email both
return the same generic `401` ("Invalid email or password") so the
API never reveals whether an account exists.

Demo account from the seed data: `demo@example.com` / `Demo@1234`.

### `GET /api/auth/me` (protected)

Send the token as `Authorization: Bearer <token>`. Returns the
current user, or `401` if the token is missing, invalid, or expired.

### Booking endpoints (protected)

All booking routes require `Authorization: Bearer <token>`. The user
id comes from the token, never from the request body. A booking
object looks like:

```json
{
  "data": {
    "id": 7,
    "status": "pending",
    "totalAmountCents": 62500,
    "expiresAt": "2026-12-20T10:10:00.000Z",
    "createdAt": "2026-12-20T10:00:00.000Z",
    "updatedAt": "2026-12-20T10:00:00.000Z",
    "show": {
      "id": 1,
      "startsAt": "2026-12-21T10:00:00.000Z",
      "basePriceCents": 25000,
      "movie": { "id": 1, "title": "The Last Metro" },
      "screen": { "id": 1, "name": "Screen 1" }
    },
    "seats": [
      { "id": 41, "row": "E", "number": 5, "type": "standard", "priceCents": 25000 },
      { "id": 61, "row": "G", "number": 1, "type": "premium", "priceCents": 37500 }
    ]
  }
}
```

#### `POST /api/bookings`

Body: `{ "showId": 1, "seatIds": [41, 61] }` — 1 to 10 seat ids, no
duplicates. There is deliberately no price field: the server
computes prices from the show's base price (premium seats cost
1.5x). Creates a `pending` booking that holds the seats until
`expiresAt` (default 10 minutes) and returns `201`.

Errors: `400` invalid selection / show already started / seat from
another screen, `404` unknown show, `409` a selected seat is
already held or booked (nothing is held in that case — the whole
request rolls back).

#### `POST /api/bookings/:id/payment/order`

Starts payment for a pending hold. The provider is decided by
server config:

- **Razorpay configured** (`RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET`
  set): creates (or reuses) a Razorpay order for the booking total
  and returns `{ provider: 'razorpay', orderId, amount, currency,
  keyId, bookingId }`. `keyId` is the public key the browser needs
  for Checkout.js; the secret never leaves the server.
- **No keys**: creates (or reuses) a mock-gateway order and returns
  `{ provider: 'mock', orderId, amount, currency, bookingId,
  expiresAt }` — the client routes to the mock gateway page and
  pays via `/payment/mock/pay` below.

Expired hold -> `410`, cancelled/confirmed -> `409`, another
user's booking -> `404`, Razorpay API failure -> `502` (booking
stays pending, safe to retry).

#### `POST /api/bookings/:id/payment/verify`

Body: `{ razorpay_order_id, razorpay_payment_id,
razorpay_signature }` from Razorpay Checkout. The server verifies
`HMAC-SHA256(order_id + "|" + payment_id, key_secret)` with a
constant-time compare, checks the order belongs to this booking
and the amount matches the booking total, then marks the payment
`paid` and the booking `confirmed` in one transaction.
Re-verifying with the same payment is idempotent. Bad signature
or order/amount mismatch -> `400`.

#### `POST /api/payments/webhook`

Razorpay server-to-server callback (no JWT; authenticity is the
`x-razorpay-signature` HMAC over the raw body, checked against
`RAZORPAY_WEBHOOK_SECRET`). `payment.captured` / `order.paid`
settle payment + booking idempotently with `/verify` — this covers
"paid but closed the tab". `payment.failed` marks the order
failed. Mounted with raw-body parsing for this route only.

#### `POST /api/bookings/:id/payment/mock/pay`

Mock gateway attempt (only when Razorpay is not configured).
Body: `{ orderId, method: 'card', cardNumber, expiry, cvv }` or
`{ orderId, method: 'upi', upiId }`. Server validates (Luhn,
expiry, CVV shape, UPI format) and applies deterministic test
outcomes: card `4111 1111 1111 1111` / UPI `success@mockpay`
succeed; `4000 0000 0000 0002` -> `402 card_declined`,
`4000 0000 0000 9995` -> `402 insufficient_funds`,
`failure@mockpay` -> `402 upi_failed`; any other instrument is
refused. Success marks the payment `paid` and confirms the
booking atomically; failure records the attempt (method + card
last4 only — full card numbers/CVVs are never stored) and leaves
the booking pending for retry with a fresh order. Re-paying a
paid order is idempotent; reusing a failed order -> `409`;
expired hold -> `410`.

#### `POST /api/bookings/:id/confirm`

Always `402 Payment is required` — bookings confirm only via a
successful payment (mock gateway or verified Razorpay), never
for free.

#### `POST /api/bookings/:id/cancel`

Cancels a pending or confirmed booking and frees its seats.
Cancelling an already-cancelled booking is idempotent (`200`).
Expired booking or a show that already started -> `409`.

#### `GET /api/bookings` and `GET /api/bookings/:id`

Your bookings, newest first (`?limit=` supported, max 100), or one
booking by id. Another user's booking returns `404` — the API never
reveals that it exists.

## How booking holds and expiry work

- Creating a booking inserts it as `pending` with
  `expires_at = now + BOOKING_HOLD_MINUTES`. While pending (or
  confirmed), its seats are held; the seat map shows them booked.
- Expiry is **lazy**: there is no background job. Before seat-map
  reads, booking creation, and booking reads/confirm/cancel, the
  server flips that show's/user's overdue pending bookings to
  `expired`. A database trigger then frees their seats. Trade-off:
  an expired row can sit as `pending` in the table until the next
  relevant request, in exchange for not running a worker/cron. At
  larger scale a periodic sweeper could be added alongside.
- Booking creation runs in **one transaction**: expire stale holds,
  validate show/seats, compute prices server-side, insert booking +
  seat rows. Any failure rolls everything back, so a request that
  clashes on one seat never leaves the other seats held.

## How authentication works

- **Passwords are never stored.** Registration hashes the password
  with bcrypt (cost 12) and stores only the hash. bcrypt is salted
  and deliberately slow, which makes brute-forcing a leaked database
  expensive. We use `bcryptjs`, the pure-JavaScript implementation,
  so there is no native build step to break installs/deploys.
- **Login returns a JWT**: a token signed with `JWT_SECRET` carrying
  only the user id (`sub`) and role, expiring after `JWT_EXPIRES_IN`
  (default 7 days). The client sends it as a Bearer token; the
  `requireAuth` middleware verifies the signature and expiry and
  attaches `req.user`. A `requireRole('admin')` guard is ready for
  future admin routes.
- **Duplicate emails are rejected by the database** (`UNIQUE` on
  `users.email`), so two simultaneous registrations cannot both
  succeed; the API maps that to `409`.

## How double-booking is prevented

The guarantee lives in PostgreSQL, not just in app code:

- `booking_seats` has a **partial unique index** on `(show_id, seat_id)`
  `WHERE is_active`, so only one active booking can hold a given seat
  for a given show. If two requests race for the same seat, the second
  insert fails with a unique-violation instead of double-booking.
- Triggers keep `booking_seats.is_active` in sync with the parent
  booking's status: pending/confirmed bookings hold their seats;
  cancelling or expiring a booking frees them automatically.
- A composite foreign key `(booking_id, show_id)` ensures a seat row
  can never reference a different show than its booking.

Phase 3's booking-creation transaction relies on this guard: if a
selected seat is already actively held, the seat insert fails with
unique-violation `23505`, the transaction rolls back, and the API
returns `409`.

## Project layout

```text
server/
├── src/
│   ├── index.js                  # entry point: env, pool, listen
│   ├── app.js                    # Express app factory (testable)
│   ├── routes/catalog.js         # /api/movies, /api/shows, seat map
│   ├── routes/auth.js            # /api/auth/register, /login, /me
│   ├── routes/bookings.js        # /api/bookings (protected)
│   ├── repositories/             # all SQL lives here (catalog/users/bookings)
│   ├── middleware/               # error handler, requireAuth/requireRole
│   ├── utils/                    # validation, JWT, pricing rules, HttpError
│   └── db/
│       ├── pool.js               # pg Pool from DATABASE_URL
│       ├── schema.sql            # tables, constraints, triggers
│       ├── seed.sql              # demo movies/screen/seats/shows
│       └── runSql.js             # npm run db:init / db:seed
└── test/                         # node:test, stubbed repository
```
