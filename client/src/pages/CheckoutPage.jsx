import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import BookingCard from '../components/BookingCard.jsx';
import { formatCountdown, formatPrice } from '../utils/format.js';
import {
  buildRazorpayOptions,
  isSimulatedOrder,
  loadRazorpayCheckout,
} from '../utils/payment.js';

// Checkout = review the seat hold and pay before it expires.
//
// Payment provider is decided by the server (Phase 5):
// - Razorpay configured: "Pay" opens Razorpay Checkout for a
//   server-created order; the server verifies the payment
//   signature before confirming. Dismissing/failing leaves the
//   booking pending and the hold countdown running, so the user
//   can retry until the hold expires.
// - No keys configured: provider is 'simulated' and the page says
//   so clearly; confirming records a simulated payment. This is
//   how the public demo runs today.
export default function CheckoutPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [booking, setBooking] = useState(null);
  const [paymentOrder, setPaymentOrder] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const orderRequestedFor = useRef(null);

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

  // Ask the server which payment provider is active (and, for
  // Razorpay, create/reuse the order) as soon as a pending hold
  // loads, so the button and note can be honest about how payment
  // will work. The order endpoint is idempotent per booking.
  useEffect(() => {
    if (!isPending || holdExpired) return;
    if (orderRequestedFor.current === booking.id) return;
    orderRequestedFor.current = booking.id;
    api
      .createPaymentOrder(booking.id)
      .then(setPaymentOrder)
      .catch((err) => {
        orderRequestedFor.current = null;
        if (err.status === 410) loadBooking();
        else setError(err.message);
      });
  }, [booking, isPending, holdExpired, loadBooking]);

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

  async function handlePaymentError(err) {
    if (err.status === 410) {
      setNotice('Your seat hold expired, so the seats were released.');
      await loadBooking();
    } else {
      setError(err.message);
    }
  }

  async function handlePay() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      // Reuse the order fetched on load; fetch fresh if that failed.
      const order = paymentOrder || (await api.createPaymentOrder(booking.id));
      setPaymentOrder(order);

      if (isSimulatedOrder(order)) {
        setBooking(await api.confirmBooking(booking.id));
        setNotice('Booking confirmed (simulated payment). See you at the movies!');
        return;
      }

      const Razorpay = await loadRazorpayCheckout();
      const checkout = new Razorpay(
        buildRazorpayOptions({
          order,
          user,
          onSuccess: async (response) => {
            // Never trust the browser: the server verifies
            // Razorpay's signature before confirming.
            try {
              setBooking(await api.verifyPayment(booking.id, response));
              setNotice('Payment successful — booking confirmed!');
            } catch (err) {
              await handlePaymentError(err);
            } finally {
              setBusy(false);
            }
          },
          onDismiss: () => {
            setBusy(false);
            setNotice(
              'Payment cancelled — your seats are still held until the timer runs out. You can try again.'
            );
          },
        })
      );
      checkout.on('payment.failed', (response) => {
        setBusy(false);
        setError(
          response?.error?.description ||
            'Payment failed. Your seats are still held — please try again.'
        );
      });
      checkout.open();
      // busy stays true while the modal is open; the success,
      // dismiss and failure callbacks above clear it.
    } catch (err) {
      setBusy(false);
      await handlePaymentError(err);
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

  const simulated = isSimulatedOrder(paymentOrder);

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
              <strong>{formatCountdown(msLeft)}</strong> — pay before the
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
                  onClick={handlePay}
                >
                  {busy
                    ? 'Processing…'
                    : simulated
                      ? `Confirm booking — ${formatPrice(booking.totalAmountCents)} (simulated payment)`
                      : `Pay ${formatPrice(booking.totalAmountCents)}`}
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

          {isPending && simulated && (
            <p className="muted">
              Simulated payment (test demo): no payment keys are
              configured on the server, so confirming records a
              simulated payment. No money is charged.
            </p>
          )}
          {isPending && !simulated && (
            <p className="muted">
              Secure payment via Razorpay (test mode). Your booking
              confirms only after the server verifies the payment.
            </p>
          )}
        </>
      )}
    </main>
  );
}
