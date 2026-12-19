# Build Roadmap

## Phase 1 — Backend foundation
- [ ] Express server setup with environment config
- [ ] PostgreSQL schema: users, movies/events, screens, seats, shows, bookings, payments
- [ ] Seed data for demo shows and seats
- [ ] REST APIs for shows and seat availability

## Phase 2 — Authentication
- [ ] Register / login with hashed passwords
- [ ] JWT-based auth middleware
- [ ] Protected booking routes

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
