// Pure formatting/pricing helpers. Kept separate from components so
// they are easy to unit-test (see format.test.js).

// Money arrives from the API as integer paise: 25000 = ₹250.00.
// Display only — the server is always the source of truth for totals.
export function formatPrice(cents) {
  const rupees = cents / 100;
  return Number.isInteger(rupees)
    ? `₹${rupees.toLocaleString('en-IN')}`
    : `₹${rupees.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
}

// Premium seats cost 1.5x the show's base price (server rule,
// mirrored here only to preview the total before booking).
export function seatPriceCents(basePriceCents, seatType) {
  return seatType === 'premium'
    ? Math.round(basePriceCents * 1.5)
    : basePriceCents;
}

export function totalForSeats(basePriceCents, seats) {
  return seats.reduce(
    (sum, seat) => sum + seatPriceCents(basePriceCents, seat.type),
    0
  );
}

// Group a flat seat list into rows: [{ row: 'A', seats: [...] }, ...]
// Rows sorted alphabetically, seats by number within a row.
export function groupSeatsByRow(seats) {
  const rows = new Map();
  for (const seat of seats) {
    if (!rows.has(seat.row)) rows.set(seat.row, []);
    rows.get(seat.row).push(seat);
  }
  return [...rows.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([row, rowSeats]) => ({
      row,
      seats: rowSeats.sort((a, b) => a.number - b.number),
    }));
}

export function formatDateTime(isoString) {
  const date = new Date(isoString);
  return date.toLocaleString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatTime(isoString) {
  return new Date(isoString).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

// Milliseconds left -> "9:59" style countdown text. Clamps at 0:00.
export function formatCountdown(msLeft) {
  const totalSeconds = Math.max(0, Math.floor(msLeft / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function seatLabel(seat) {
  return `${seat.row}${seat.number}`;
}
