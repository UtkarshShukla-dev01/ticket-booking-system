import { formatDateTime, formatPrice, seatLabel } from '../utils/format.js';

// One booking summary, shared by My Bookings and the checkout page.
// Action buttons are passed in as children so each page decides
// which actions (confirm / cancel) apply.
export default function BookingCard({ booking, children }) {
  return (
    <article className="booking-card">
      <div className="booking-card-head">
        <h3>{booking.show.movie.title}</h3>
        <span className={`badge badge-${booking.status}`}>{booking.status}</span>
      </div>
      <p className="muted">
        {formatDateTime(booking.show.startsAt)} · {booking.show.screen.name}
      </p>
      <p>
        Seats:{' '}
        <strong>{booking.seats.map(seatLabel).join(', ') || '—'}</strong>
      </p>
      <p>
        Total: <strong>{formatPrice(booking.totalAmountCents)}</strong>
        <span className="muted"> · Booking #{booking.id}</span>
      </p>
      {children && <div className="booking-actions">{children}</div>}
    </article>
  );
}
