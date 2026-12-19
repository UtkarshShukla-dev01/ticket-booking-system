# Ticket Booking System

A full-stack ticket booking application being built with React, Node.js, Express and PostgreSQL.

> Status: work in progress. Phase 1 (backend foundation) and Phase 2
> (authentication) are done and tested; frontend, booking creation and
> payments are still to come. Features are checked off only as they
> are implemented and tested.

## Features

- [x] Browse movies and upcoming showtimes (API)
- [x] Seat map API with available/booked status per show
- [x] User registration and login (bcrypt-hashed passwords, JWT auth)
- [ ] Interactive seat selection (frontend)
- [ ] Booking flow with seat locking to prevent double-booking
- [ ] Test-mode payment integration
- [ ] Booking history and cancellation
- [ ] Admin panel for shows, screens and pricing
- [ ] Responsive UI
- [ ] Deployed frontend and backend

## Tech stack

- **Frontend:** React, JavaScript, HTML, CSS (planned)
- **Backend:** Node.js, Express, REST APIs
- **Database:** PostgreSQL
- **Tools:** Git, GitHub, Docker Compose for local Postgres

## Project structure

```text
ticket-booking-system/
├── client/   # React frontend (to be added)
├── server/   # Node.js + Express API — see server/README.md
└── docs/     # Roadmap and design notes
```

## Run the backend locally

```bash
docker compose up -d     # Postgres on localhost:5432
cd server
npm install
cp .env.example .env
npm run db:init          # create tables
npm run db:seed          # demo movies, screen, seats, shows
npm run dev              # API on http://localhost:4000
```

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
```

Demo account from the seed data: `demo@example.com` / `Demo@1234`.

Full endpoint docs and design notes: [server/README.md](server/README.md).

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md) for the phase-by-phase build plan.

## Author

Utkarsh Shukla — Bennett University, B.E. Computer Science (2025)
