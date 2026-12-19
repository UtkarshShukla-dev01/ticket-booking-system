import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import BookingCard from '../components/BookingCard.jsx';
import { formatCountdown } from '../utils/format.js';

// Checkout = review the seat hold and confirm it before it expires.
// Payment is NOT integrated yet (Phase 5): confirming simulates a
// successful payment, and the copy below says so honestly.
export default function CheckoutPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const loadBooking = useCallback(() => {
    return api
      .getBooking(bookingId)
      .then(setBooking)
      .catch((err) => setError(err.message));
  }, [bookingId]);

  useEffect(() => {
    loadBooking();
  }, [loadBooking]);

  const isPending = booking?.status === 'pending';
  const msLeft = booking ? new Date(booking.expiresAt).getTime() - now : 0;
  const holdExpired = isPending && msLeft <= 0;

  // Tick every second while a hold is active so the countdown moves.
  useEffect(() => {
    if (!isPending) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isPending]);

  // When the countdown hits zero, re-fetch: the server will have
  // marked the hold expired and released the seats.
  useEffect(() => {
    if (holdExpired) loadBooking();
  }, [holdExpired, loadBooking]);

  async function handleConfirm() {
    setBusy(true);
    setError('');
    try {
      setBooking(await api.confirmBooking(booking.id));
      setNotice('Booking confirmed. See you at the movies!');
    } catch (err) {
      if (err.status === 410) {
        setNotice('Your seat hold expired, so the seats were released.');
        await loadBooking();
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    setBusy(true);
    setError('');
    try {
      setBooking(await api.cancelBooking(booking.id));
      setNotice('Booking cancelled and seats released.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page page-narrow">
      <h1>Checkout</h1>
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
      {!booking && !error && <p className="muted">Loading booking…</p>}

      {booking && (
        <>
          {isPending && !holdExpired && (
            <p className="hold-timer" role="timer" aria-label="Time left to confirm">
              Seats held for{' '}
              <strong>{formatCountdown(msLeft)}</strong> — confirm before the
              timer runs out.
            </p>
          )}
          {booking.status === 'expired' && (
            <p className="alert alert-error" role="alert">
              This hold expired and the seats were released.{' '}
              <Link to={`/shows/${booking.show.id}/seats`}>
                Pick seats again
              </Link>
            </p>
          )}

          <BookingCard booking={booking}>
            {isPending && !holdExpired && (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-large"
                  disabled={busy}
                  onClick={handleConfirm}
                >
                  {busy ? 'Confirming…' : 'Confirm booking'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={handleCancel}
                >
                  Cancel hold
                </button>
              </>
            )}
            {booking.status === 'confirmed' && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => navigate('/my-bookings')}
              >
                View my bookings
              </button>
            )}
          </BookingCard>

          {isPending && (
            <p className="muted">
              Note: payment integration is coming in a later phase —
              confirming currently simulates a successful payment. No money
              is charged.
            </p>
          )}
        </>
      )}
    </main>
  );
}
