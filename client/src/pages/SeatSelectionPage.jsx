import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import SeatMap from '../components/SeatMap.jsx';
import {
  formatDateTime,
  formatPrice,
  seatLabel,
  totalForSeats,
} from '../utils/format.js';

const MAX_SEATS = 10; // matches the server-side limit

export default function SeatSelectionPage() {
  const { showId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [show, setShow] = useState(null);
  const [seats, setSeats] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadSeatMap = useCallback(() => {
    return api
      .getSeatMap(showId)
      .then((data) => setSeats(data.seats))
      .catch((err) => setError(err.message));
  }, [showId]);

  useEffect(() => {
    api
      .getShow(showId)
      .then(setShow)
      .catch((err) => setError(err.message));
    loadSeatMap();
  }, [showId, loadSeatMap]);

  const selectedSeats = useMemo(
    () => (seats || []).filter((seat) => selectedIds.has(seat.id)),
    [seats, selectedIds]
  );
  const totalCents = show
    ? totalForSeats(show.basePriceCents, selectedSeats)
    : 0;

  function toggleSeat(seat) {
    setNotice('');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) {
        next.delete(seat.id);
      } else if (next.size >= MAX_SEATS) {
        setNotice(`You can select at most ${MAX_SEATS} seats per booking.`);
      } else {
        next.add(seat.id);
      }
      return next;
    });
  }

  async function handleContinue() {
    if (!user) {
      // Remember where we were so login can send us back here.
      navigate('/login', { state: { from: location.pathname } });
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const booking = await api.createBooking(show.id, [...selectedIds]);
      navigate(`/checkout/${booking.id}`);
    } catch (err) {
      if (err.status === 409) {
        // Someone grabbed a seat first: refresh the map so the
        // taken seats show as booked, and clear the selection.
        setNotice(
          'One of those seats was just booked by someone else. Please pick again.'
        );
        setSelectedIds(new Set());
        await loadSeatMap();
      } else if (err.status === 401) {
        navigate('/login', { state: { from: location.pathname } });
      } else {
        setError(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="page">
      <p>
        <Link to={show ? `/movies/${show.movie.id}/shows` : '/'}>← Showtimes</Link>
      </p>
      <h1>{show ? show.movie.title : 'Select seats'}</h1>
      {show && (
        <p className="muted">
          {formatDateTime(show.startsAt)} · {show.screen.name} · standard{' '}
          {formatPrice(show.basePriceCents)}, premium{' '}
          {formatPrice(Math.round(show.basePriceCents * 1.5))}
        </p>
      )}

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
      {!seats && !error && <p className="muted">Loading seat map…</p>}

      {seats && (
        <SeatMap seats={seats} selectedIds={selectedIds} onToggle={toggleSeat} />
      )}

      <div className="selection-bar">
        <div>
          <p>
            {selectedSeats.length === 0
              ? 'No seats selected'
              : `Selected: ${selectedSeats.map(seatLabel).join(', ')}`}
          </p>
          <p className="muted">
            Total: <strong>{formatPrice(totalCents)}</strong> (final total is
            calculated by the server)
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-large"
          disabled={selectedSeats.length === 0 || submitting}
          onClick={handleContinue}
        >
          {submitting
            ? 'Holding seats…'
            : user
              ? 'Hold seats & continue'
              : 'Log in to book'}
        </button>
      </div>
    </main>
  );
}
