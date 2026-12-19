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
- [x] Protected booking routes (arrived with Phase 3 booking creation)

## Phase 3 — Booking core ✅
- [x] Seat selection API (create booking from show + seat ids)
- [x] Temporary seat locking with expiry (pending hold, lazy expiry)
- [x] Prevent double-booking with database constraints/transactions
- [x] Booking confirmation and history (confirm simulates payment until Phase 5)
- [x] Cancellation flow

## Phase 4 — Frontend ✅
- [x] React app setup and routing (Vite + React Router)
- [x] Home / show listing page
- [x] Seat map UI (selection, legend, live total preview)
- [x] Login, checkout (hold countdown) and my-bookings pages
- [x] Responsive design (dark cinema theme, plain CSS)

## Phase 5 — Payments ✅ (code complete; test keys not yet configured)
- [x] Razorpay test-mode integration: server-created orders
      (amount from booking total), Checkout.js modal, server-side
      HMAC signature verification, webhook (payment.captured /
      order.paid / payment.failed) with raw-body verification
- [x] Mock payment gateway when no keys are configured: gateway
      page with Card/UPI tabs, deterministic test outcomes
      (4111… success, 4000…0002 declined, 4000…9995 insufficient
      funds, success/failure@mockpay), failed attempts recorded
      with reason + card last4 only, retry with a fresh order;
      free /confirm always blocked (402)
- [x] Payment success/failure/dismiss handling (booking stays
      pending, hold countdown continues, retry allowed)
- [x] Booking confirmed atomically with payment in one transaction
- [ ] Enable with real Razorpay test keys + verify a test payment
      end to end (needs account keys in Render dashboard)

## Phase 6 — Admin and polish
- [ ] Admin login and dashboard
- [ ] Add/edit shows, screens and pricing
- [ ] Error handling, validation and loading states
- [x] Basic tests for booking logic (done with Phase 3)

## Phase 7 — Deployment
- [x] Deployment config + CI (render.yaml, client/vercel.json, GitHub Actions, DEPLOYMENT.md)
- [x] Deploy frontend (Vercel: https://cinebook-eight-iota.vercel.app)
- [x] Deploy backend and database (Render: https://ticket-booking-api-azqz.onrender.com)
- [x] Add live demo link to README (screenshots still to add)
