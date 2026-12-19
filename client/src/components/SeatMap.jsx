import { groupSeatsByRow, seatLabel } from '../utils/format.js';

// Interactive seat grid. Selection state lives in the parent page;
// this component only renders seats and reports clicks.
// A seat can be: available, selected (by you), booked (disabled),
// and premium rows get a gold outline.
export default function SeatMap({ seats, selectedIds, onToggle }) {
  const rows = groupSeatsByRow(seats);

  return (
    <div className="seat-map">
      <div className="screen" aria-hidden="true">
        SCREEN
      </div>
      {rows.map(({ row, seats: rowSeats }) => (
        <div className="seat-row" key={row}>
          <span className="row-label" aria-hidden="true">
            {row}
          </span>
          {rowSeats.map((seat) => {
            const isBooked = seat.status === 'booked';
            const isSelected = selectedIds.has(seat.id);
            const className = [
              'seat',
              seat.type === 'premium' ? 'seat-premium' : '',
              isBooked ? 'seat-booked' : '',
              isSelected ? 'seat-selected' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={seat.id}
                type="button"
                className={className}
                disabled={isBooked}
                aria-pressed={isSelected}
                aria-label={`Seat ${seatLabel(seat)}, ${seat.type}${
                  isBooked ? ', booked' : isSelected ? ', selected' : ', available'
                }`}
                onClick={() => onToggle(seat)}
              >
                {seat.number}
              </button>
            );
          })}
          <span className="row-label" aria-hidden="true">
            {row}
          </span>
        </div>
      ))}
      <ul className="legend" aria-label="Seat legend">
        <li>
          <span className="legend-swatch seat" aria-hidden="true" /> Available
        </li>
        <li>
          <span className="legend-swatch seat seat-selected" aria-hidden="true" />{' '}
          Selected
        </li>
        <li>
          <span className="legend-swatch seat seat-booked" aria-hidden="true" />{' '}
          Booked
        </li>
        <li>
          <span className="legend-swatch seat seat-premium" aria-hidden="true" />{' '}
          Premium
        </li>
      </ul>
    </div>
  );
}
