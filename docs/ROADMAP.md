# Build Roadmap

## Phase 1 — Backend foundation ✅
- [x] Express server setup with environment config
- [x] PostgreSQL schema: users, movies, screens, seats, shows, bookings, booking_seats, payments
- [x] Seed data for demo movies, screen, seats and shows
- [x] REST APIs for movies, upcoming shows and seat availability
- [x] API + unit tests (stubbed repository, no live DB needed)
- [x] Docker Compose for local Postgres

## Phase 2 — Authentication ✅
- [x] Register / login with bcrypt-hashed passwords
- [x] JWT-based auth middleware (+ role guard for future admin routes)
- [x] Protected route example: `GET /api/auth/me`
- [ ] Protected booking routes (arrive with Phase 3 booking creation)

## Phase 3 — Booking core
- [ ] Seat selection API
- [ ] Temporary seat locking with expiry
- [ ] Prevent double-booking with database constraints/transactions
- [ ] Booking confirmation and history
- [ ] Cancellation flow

## Phase 4 — Frontend
- [ ] React app setup and routing
- [ ] Home / show listing page
- [ ] Seat map UI
- [ ] Login, checkout and my-bookings pages
- [ ] Responsive design

## Phase 5 — Payments
- [ ] Test-mode payment integration
- [ ] Payment success/failure handling
- [ ] Booking status updates after payment

## Phase 6 — Admin and polish
- [ ] Admin login and dashboard
- [ ] Add/edit shows, screens and pricing
- [ ] Error handling, validation and loading states
- [ ] Basic tests for booking logic

## Phase 7 — Deployment
- [ ] Deploy frontend
- [ ] Deploy backend and database
- [ ] Add live demo link and screenshots to README
