import { describe, expect, it } from 'vitest';
import {
  formatCountdown,
  formatPrice,
  groupSeatsByRow,
  seatPriceCents,
  totalForSeats,
} from './format.js';

describe('formatPrice', () => {
  it('formats integer paise as rupees', () => {
    expect(formatPrice(25000)).toBe('₹250');
    expect(formatPrice(37500)).toBe('₹375');
    expect(formatPrice(0)).toBe('₹0');
  });

  it('keeps paise when there is a fraction', () => {
    expect(formatPrice(25050)).toBe('₹250.50');
  });
});

describe('seat pricing preview', () => {
  it('charges standard seats the base price and premium 1.5x', () => {
    expect(seatPriceCents(25000, 'standard')).toBe(25000);
    expect(seatPriceCents(25000, 'premium')).toBe(37500);
  });

  it('totals a mixed selection', () => {
    const seats = [{ type: 'standard' }, { type: 'premium' }];
    expect(totalForSeats(25000, seats)).toBe(62500);
  });
});

describe('groupSeatsByRow', () => {
  it('groups and sorts rows and seats', () => {
    const seats = [
      { id: 3, row: 'B', number: 2 },
      { id: 1, row: 'A', number: 2 },
      { id: 2, row: 'A', number: 1 },
    ];
    const rows = groupSeatsByRow(seats);
    expect(rows.map((r) => r.row)).toEqual(['A', 'B']);
    expect(rows[0].seats.map((s) => s.number)).toEqual([1, 2]);
  });
});

describe('formatCountdown', () => {
  it('formats mm:ss and clamps at zero', () => {
    expect(formatCountdown(10 * 60 * 1000)).toBe('10:00');
    expect(formatCountdown(9 * 60 * 1000 + 5000)).toBe('9:05');
    expect(formatCountdown(-5000)).toBe('0:00');
  });
});
