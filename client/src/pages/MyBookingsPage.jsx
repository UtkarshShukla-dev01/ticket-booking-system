import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import BookingCard from '../components/BookingCard.jsx';

export default function MyBookingsPage() {
  const [bookings, setBookings] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);

  const loadBookings = useCallback(() => {
    return api
      .getBookings()
      .then(setBookings)
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    loadBookings();
  }, [loadBookings]);

  async function act(booking) {
    setBusyId(booking.id);
    setError('');
    setNotice('');
    try {
      await api.cancelBooking(booking.id);
      setNotice('Booking cancelled.');
      await loadBookings();
    } catch (err) {
      setError(err.message);
      await loadBookings(); // status may have changed (e.g. expired)
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="page">
      <h1>My bookings</h1>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="alert alert-notice" role="status">
          {notice}
        </p>
      )}
      {!bookings && !error && <p className="muted">Loading bookings…</p>}
      {bookings && bookings.length === 0 && (
        <p className="muted">
          No bookings yet. <Link to="/">Browse movies</Link> to book your first
          show.
        </p>
      )}

      <div className="booking-list">
        {bookings?.map((booking) => {
          const holdActive =
            booking.status === 'pending' &&
            new Date(booking.expiresAt).getTime() > Date.now();
          const canCancel =
            booking.status === 'confirmed' || holdActive;
          return (
            <BookingCard key={booking.id} booking={booking}>
              {holdActive && (
                // Payment happens on the checkout page (Razorpay or
                // mock gateway, decided by the server) — confirming
                // directly from here would bypass payment.
                <Link
                  className="btn btn-primary"
                  to={`/checkout/${booking.id}`}
                >
                  Pay &amp; confirm
                </Link>
              )}
              {canCancel && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busyId === booking.id}
                  onClick={() => act(booking)}
                >
                  Cancel booking
                </button>
              )}
            </BookingCard>
          );
        })}
      </div>
    </main>
  );
}
