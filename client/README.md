# CineBook client (React frontend)

React + Vite frontend for the ticket booking system. Plain CSS,
JavaScript (no TypeScript), React Router for pages. The only runtime
dependencies are `react`, `react-dom` and `react-router-dom` — kept
deliberately small so every part is easy to explain.

## Run the full stack locally

You need three things running: Postgres, the API, and this client.

```bash
# 1. From the repo root: start Postgres
docker compose up -d

# 2. API (terminal 1)
cd server
npm install
cp .env.example .env
npm run db:init
npm run db:seed
npm run dev            # http://localhost:4000

# 3. Client (terminal 2)
cd client
npm install
npm run dev            # http://localhost:5173
```

Open http://localhost:5173. Demo account: `demo@example.com` /
`Demo@1234` (the login page can fill it in for you).

The API allows the Vite origin via `CORS_ORIGIN=http://localhost:5173`
in `server/.env.example`, so no extra config is needed locally.

## Environment

| Variable | Default | What it does |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `http://localhost:4000` | Base URL of the API. Copy `.env.example` to `.env` to change it (e.g. when deployed). |

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with hot reload |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Unit tests (Vitest) for the formatting/pricing helpers |

## Pages

| Route | Page | Login needed |
| --- | --- | --- |
| `/` | Movie list | No |
| `/movies/:movieId/shows` | Showtimes for a movie | No |
| `/shows/:showId/seats` | Interactive seat map (max 10 seats) | To book |
| `/checkout/:bookingId` | Hold countdown, confirm/cancel | Yes |
| `/my-bookings` | Booking history with status badges | Yes |
| `/login`, `/signup` | Auth (demo login hint on the login page) | No |

Booking flow: pick seats → **Hold seats & continue** creates a
`pending` booking that holds the seats for ~10 minutes → checkout
shows a live countdown → **Pay** finalises it. The server decides
the payment provider (Phase 5): with Razorpay keys configured,
Pay opens Razorpay Checkout for a server-created order and the
server verifies the payment signature; without keys the provider
is simulated and the checkout page says so clearly. Dismissing or
failing a payment leaves the hold running so you can retry.

Edge cases handled in the UI:

- **Seat taken (409):** the seat map refreshes and asks you to pick again.
- **Hold expired (410):** message shown, seats released, link back to the map.
- **Not logged in:** booking/checkout/my-bookings redirect to login
  and return you to where you were.
- Loading, error and empty states on every data page.

## How it is organised

```text
client/src/
├── main.jsx              # entry: Router + AuthProvider + App
├── App.jsx               # route table + ProtectedRoute
├── api.js                # all fetch calls; unwraps {data}/{error},
│                         # attaches JWT, throws ApiError(status)
├── auth/AuthContext.jsx  # user state, login/signup/logout,
│                         # token persisted in localStorage
├── components/
│   ├── Header.jsx        # nav + login state
│   ├── SeatMap.jsx       # seat grid, legend, selection clicks
│   └── BookingCard.jsx   # booking summary (checkout + history)
├── pages/                # one component per route
└── utils/format.js       # price/date/countdown helpers (+ tests)
```

Design notes:

- **State:** server data is fetched per page with `useEffect`;
  seat selection is a `Set` of seat ids in the seat page; auth is
  the only global state (React Context). No state library needed
  at this size.
- **Prices:** the seat page previews the total (premium = 1.5×
  base), but the server always calculates the real total — the
  client never sends a price.
- **JWT storage:** `localStorage`, so refresh keeps you logged in.
  Trade-off: any JS on the page could read it (XSS risk); the
  stricter option is an httpOnly cookie from the server. Token
  expiry (7 days) limits exposure.
- **Styling:** one plain-CSS file, dark cinema theme, responsive
  grid, accessible labels/`aria-pressed` on seats, no external
  fonts or images (poster area is a styled initial).
