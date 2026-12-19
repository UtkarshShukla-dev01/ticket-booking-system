# Ticket Booking System

A full-stack ticket booking application being built with React, Node.js, Express and PostgreSQL.

> Status: work in progress, deployed live. Backend (catalogue, auth,
> booking core, payments) and the React frontend are done, tested
> and deployed: frontend on Vercel, backend + database on Render.
> Payments: a built-in mock payment gateway (card/UPI test flows,
> clearly labelled demo-only) powers the live demo with zero
> external accounts, and a Razorpay test-mode integration
> (server-created orders, signature verification, webhook) is
> ready to switch on with test keys in the Render dashboard
> (see DEPLOYMENT.md). Features
> are checked off only as they are implemented and tested.
>
> **Live demo:** https://cinebook-eight-iota.vercel.app
> (demo login `demo@example.com` / `Demo@1234`; free-tier backend
> may take ~30–60s to wake on first load)

## Features

- [x] Browse movies and upcoming showtimes (API)
- [x] Seat map API with available/booked status per show
- [x] User registration and login (bcrypt-hashed passwords, JWT auth)
- [x] Interactive seat selection (React seat map UI)
- [x] Booking flow API with seat holds, expiry and double-booking prevention
- [x] Mock payment gateway with card/UPI test flows (demo-only,
      deterministic success/decline outcomes, retry on failure)
- [x] Razorpay test-mode integration ready (orders, signature
      verification, webhook) — activates when test keys are set
- [x] Booking history and cancellation (API + UI)
- [ ] Admin panel for shows, screens and pricing
- [x] Responsive UI (dark cinema theme, mobile-first)
- [x] Deployed live: frontend on Vercel, backend + database on Render (see DEPLOYMENT.md)

## Tech stack

- **Frontend:** React, React Router, Vite, JavaScript, plain CSS
- **Backend:** Node.js, Express, REST APIs
- **Database:** PostgreSQL
- **Tools:** Git, GitHub, Docker Compose for local Postgres

## Project structure

```text
ticket-booking-system/
├── client/   # React frontend (CineBook) — see client/README.md
├── server/   # Node.js + Express API — see server/README.md
└── docs/     # Roadmap and design notes
```

## Run it locally (full stack)

```bash
docker compose up -d     # Postgres on localhost:5432

# Terminal 1 — API
cd server
npm install
cp .env.example .env
npm run db:init          # create tables
npm run db:seed          # demo movies, screen, seats, shows
npm run dev              # API on http://localhost:4000

# Terminal 2 — frontend
cd client
npm install
npm run dev              # app on http://localhost:5173
```

Open http://localhost:5173 and log in with the demo account below,
or sign up. Frontend details: [client/README.md](client/README.md).

Try it:

```bash
curl http://localhost:4000/health
curl http://localhost:4000/api/movies
curl http://localhost:4000/api/shows
curl http://localhost:4000/api/shows/1/seats

# Register, then use the returned token:
curl -X POST http://localhost:4000/api/auth/register \
  -H 'content-type: application/json' \
  -d '{"name":"Your Name","email":"you@example.com","password":"secret-password"}'
curl http://localhost:4000/api/auth/me -H 'authorization: Bearer <token>'

# Book seats (ids from the seat map), then confirm the hold:
curl -X POST http://localhost:4000/api/bookings \
  -H 'content-type: application/json' -H 'authorization: Bearer <token>' \
  -d '{"showId":1,"seatIds":[41,42]}'
curl -X POST http://localhost:4000/api/bookings/1/confirm \
  -H 'authorization: Bearer <token>'
curl http://localhost:4000/api/bookings -H 'authorization: Bearer <token>'
```

Demo account from the seed data: `demo@example.com` / `Demo@1234`.

Full endpoint docs and design notes: [server/README.md](server/README.md).

## Deployment

- **Frontend (Vercel):** https://cinebook-eight-iota.vercel.app
- **Backend + PostgreSQL (Render):**
  https://ticket-booking-api-azqz.onrender.com/health
  (free tier sleeps when idle; first request may take ~30–60s)

The server applies the idempotent schema + demo seed on startup
(`RUN_DB_SETUP=true`), so demo shows stay in the future.
Step-by-step: [DEPLOYMENT.md](DEPLOYMENT.md).

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md) for the phase-by-phase build plan.

## Author

Utkarsh Shukla — Bennett University, B.E. Computer Science (2025)
