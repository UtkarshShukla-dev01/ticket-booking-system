import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import BookingCard from '../components/BookingCard.jsx';
import { formatCountdown, formatPrice } from '../utils/format.js';
import {
  MOCK_TEST_CREDENTIALS,
  formatCardNumber,
  formatExpiry,
  isMockOrder,
  validateCardForm,
  validateUpiForm,
} from '../utils/payment.js';

// Mock payment gateway page (demo only, no real money).
//
// Shown when the server has no Razorpay keys configured: instead of
// a bare "simulated confirm", checkout routes here and the payer
// goes through a realistic gateway flow — server-created order,
// card/UPI tabs, deterministic test outcomes, decline + retry —
// while the seat-hold countdown keeps running. Only documented
// test credentials succeed (see the hint box); the server
// re-validates everything and confirms the booking atomically.
export default function MockGatewayPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const [booking, setBooking] = useState(null);
  const [order, setOrder] = useState(null);
  const [method, setMethod] = useState('card');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvv, setCvv] = useState('');
  const [upiId, setUpiId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [processing, setProcessing] = useState(false);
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

  // Create/reuse the mock order for this hold.
  useEffect(() => {
    if (!isPending || holdExpired || success) return;
    if (orderRequestedFor.current === booking.id) return;
    orderRequestedFor.current = booking.id;
    api
      .createPaymentOrder(booking.id)
      .then((created) => {
        if (!isMockOrder(created)) {
          // Razorpay got configured meanwhile: back to checkout,
          // which opens the real Razorpay modal.
          navigate(`/checkout/${booking.id}`, { replace: true });
          return;
        }
        setOrder(created);
      })
      .catch((err) => {
        orderRequestedFor.current = null;
        if (err.status === 410) loadBooking();
        else setError(err.message);
      });
  }, [booking, isPending, holdExpired, success, loadBooking, navigate]);

  useEffect(() => {
    if (!isPending || success) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isPending, success]);

  useEffect(() => {
    if (holdExpired && !success) loadBooking();
  }, [holdExpired, success, loadBooking]);

  async function handlePay(event) {
    event.preventDefault();
    const validationError =
      method === 'card'
        ? validateCardForm({ cardNumber, expiry, cvv })
        : validateUpiForm(upiId);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (!order) {
      setError('Payment order is still loading — try again in a moment.');
      return;
    }
    setProcessing(true);
    setError('');
    try {
      // Brief simulated processing so the flow feels like a real
      // gateway round-trip; the server decides the outcome.
      const [confirmed] = await Promise.all([
        api.payMock(booking.id, {
          orderId: order.orderId,
          method,
          ...(method === 'card'
            ? { cardNumber, expiry, cvv }
            : { upiId: upiId.trim() }),
        }),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
      setBooking(confirmed);
      setSuccess(true);
    } catch (err) {
      if (err.status === 410) {
        setError('Your seat hold expired, so the seats were released.');
        await loadBooking();
      } else {
        // Declined/failed attempt: booking is still pending. The
        // failed order cannot be reused, so fetch a fresh order
        // for the retry.
        setError(err.message);
        orderRequestedFor.current = null;
        setOrder(null);
        api
          .createPaymentOrder(booking.id)
          .then(setOrder)
          .catch(() => {});
      }
    } finally {
      setProcessing(false);
    }
  }

  const amount = order?.amount ?? booking?.totalAmountCents;

  return (
    <main className="page page-narrow">
      <h1>Mock Payment Gateway</h1>
      <p className="alert alert-notice" role="note">
        <strong>Demo only — no real money.</strong> This is CineBook&apos;s
        built-in mock gateway. Use the test credentials below; real
        cards will not work here.
      </p>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {!booking && !error && <p className="muted">Loading booking…</p>}

      {booking && success && (
        <>
          <p className="alert alert-notice" role="status">
            Payment successful — booking confirmed! See you at the
            movies.
          </p>
          <BookingCard booking={booking}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate('/my-bookings')}
            >
              View my bookings
            </button>
          </BookingCard>
        </>
      )}

      {booking && !success && (
        <>
          {isPending && !holdExpired && (
            <p className="hold-timer" role="timer" aria-label="Time left to pay">
              Seats held for <strong>{formatCountdown(msLeft)}</strong> —
              pay before the timer runs out.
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
          {booking.status === 'confirmed' && (
            <p className="alert alert-notice" role="status">
              This booking is already confirmed.{' '}
              <Link to="/my-bookings">View my bookings</Link>
            </p>
          )}

          <BookingCard booking={booking} />

          {isPending && !holdExpired && (
            <form className="form gateway-form" onSubmit={handlePay}>
              <div className="gateway-amount">
                Amount payable{' '}
                <strong>{amount != null ? formatPrice(amount) : '—'}</strong>
              </div>

              <div className="gateway-tabs" role="tablist" aria-label="Payment method">
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'card'}
                  className={`btn ${method === 'card' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setMethod('card')}
                >
                  Card
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={method === 'upi'}
                  className={`btn ${method === 'upi' ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => setMethod('upi')}
                >
                  UPI
                </button>
              </div>

              {method === 'card' ? (
                <>
                  <label>
                    Card number
                    <input
                      inputMode="numeric"
                      autoComplete="cc-number"
                      placeholder="4111 1111 1111 1111"
                      value={cardNumber}
                      onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                    />
                  </label>
                  <div className="gateway-row">
                    <label>
                      Expiry (MM/YY)
                      <input
                        inputMode="numeric"
                        autoComplete="cc-exp"
                        placeholder="12/28"
                        value={expiry}
                        onChange={(e) => setExpiry(formatExpiry(e.target.value))}
                      />
                    </label>
                    <label>
                      CVV
                      <input
                        inputMode="numeric"
                        autoComplete="cc-csc"
                        placeholder="123"
                        maxLength={3}
                        value={cvv}
                        onChange={(e) =>
                          setCvv(e.target.value.replace(/\D/g, '').slice(0, 3))
                        }
                      />
                    </label>
                  </div>
                </>
              ) : (
                <label>
                  UPI id
                  <input
                    autoComplete="off"
                    placeholder="success@mockpay"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                  />
                </label>
              )}

              <button
                type="submit"
                className="btn btn-primary btn-large"
                disabled={processing || !order}
              >
                {processing
                  ? 'Processing payment…'
                  : `Pay ${amount != null ? formatPrice(amount) : ''}`}
              </button>
              <Link className="btn btn-ghost" to={`/checkout/${booking.id}`}>
                Cancel and back to checkout
              </Link>
            </form>
          )}

          {isPending && (
            <div className="demo-box">
              <p>
                <strong>Test credentials</strong> (any future expiry, any
                3-digit CVV):
              </p>
              <ul className="gateway-hints">
                <li>
                  Success card: <code>{MOCK_TEST_CREDENTIALS.successCard}</code>
                </li>
                <li>
                  Declined card: <code>{MOCK_TEST_CREDENTIALS.declinedCard}</code>
                </li>
                <li>
                  Insufficient funds:{' '}
                  <code>{MOCK_TEST_CREDENTIALS.insufficientFundsCard}</code>
                </li>
                <li>
                  Success UPI: <code>{MOCK_TEST_CREDENTIALS.successUpi}</code>
                </li>
                <li>
                  Failed UPI: <code>{MOCK_TEST_CREDENTIALS.failureUpi}</code>
                </li>
              </ul>
            </div>
          )}
        </>
      )}
    </main>
  );
}
