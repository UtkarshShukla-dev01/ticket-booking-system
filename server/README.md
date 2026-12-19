# Ticket Booking API (server)

Node.js + Express + PostgreSQL backend for the ticket booking system.
Phase 1 is the read-only catalogue: movies, upcoming shows, and seat maps.
Authentication, booking creation and payments come in later phases
(see [../docs/ROADMAP.md](../docs/ROADMAP.md)).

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
The seed data books seats E5 and E6 at the earliest show.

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

Phase 3 adds the booking-creation transaction that uses this guard,
plus temporary seat holds with expiry.

## Project layout

```text
server/
├── src/
│   ├── index.js                  # entry point: env, pool, listen
│   ├── app.js                    # Express app factory (testable)
│   ├── routes/catalog.js         # /api/movies, /api/shows, seat map
│   ├── repositories/             # all SQL lives here
│   ├── middleware/errorHandler.js
│   ├── utils/                    # validation, seat summary, HttpError
│   └── db/
│       ├── pool.js               # pg Pool from DATABASE_URL
│       ├── schema.sql            # tables, constraints, triggers
│       ├── seed.sql              # demo movies/screen/seats/shows
│       └── runSql.js             # npm run db:init / db:seed
└── test/                         # node:test, stubbed repository
```
