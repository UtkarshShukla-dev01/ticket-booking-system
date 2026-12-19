import { describe, expect, it, vi } from 'vitest';
import {
  buildRazorpayOptions,
  formatCardNumber,
  formatExpiry,
  isMockOrder,
  isSimulatedOrder,
  loadRazorpayCheckout,
  luhnValid,
  validateCardForm,
  validateUpiForm,
  RAZORPAY_CHECKOUT_SRC,
} from './payment.js';

describe('isSimulatedOrder', () => {
  it('treats missing/mock orders as non-Razorpay', () => {
    expect(isSimulatedOrder(null)).toBe(true);
    expect(isSimulatedOrder({ provider: 'mock' })).toBe(true);
    expect(isSimulatedOrder({ provider: 'razorpay' })).toBe(false);
  });
});

describe('buildRazorpayOptions', () => {
  it('uses server order amount/key and wires callbacks', () => {
    const onSuccess = vi.fn();
    const onDismiss = vi.fn();
    const options = buildRazorpayOptions({
      order: {
        provider: 'razorpay',
        bookingId: 7,
        orderId: 'order_abc',
        amount: 62500,
        currency: 'INR',
        keyId: 'rzp_test_public',
      },
      user: { name: 'Demo User', email: 'demo@example.com' },
      onSuccess,
      onDismiss,
    });

    expect(options.key).toBe('rzp_test_public');
    expect(options.amount).toBe(62500);
    expect(options.currency).toBe('INR');
    expect(options.order_id).toBe('order_abc');
    expect(options.prefill).toEqual({
      name: 'Demo User',
      email: 'demo@example.com',
    });
    expect(options.handler).toBe(onSuccess);
    expect(options.modal.ondismiss).toBe(onDismiss);
  });
});

describe('loadRazorpayCheckout', () => {
  it('resolves immediately when Razorpay is already loaded', async () => {
    const Razorpay = function Razorpay() {};
    await expect(
      loadRazorpayCheckout({}, { Razorpay })
    ).resolves.toBe(Razorpay);
  });

  it('injects the checkout script once and resolves on load', async () => {
    const appended = [];
    const doc = {
      createElement: () => ({}),
      body: { appendChild: (el) => appended.push(el) },
    };
    const win = {};
    const promise = loadRazorpayCheckout(doc, win);
    expect(appended).toHaveLength(1);
    expect(appended[0].src).toBe(RAZORPAY_CHECKOUT_SRC);
    win.Razorpay = function Razorpay() {};
    appended[0].onload();
    await expect(promise).resolves.toBe(win.Razorpay);
  });
});

describe('mock gateway helpers', () => {
  it('detects mock orders', () => {
    expect(isMockOrder({ provider: 'mock' })).toBe(true);
    expect(isMockOrder({ provider: 'razorpay' })).toBe(false);
    expect(isMockOrder(null)).toBe(false);
  });

  it('formats card number in groups of four and expiry as MM/YY', () => {
    expect(formatCardNumber('4111111111111111')).toBe('4111 1111 1111 1111');
    expect(formatCardNumber('4111-1111')).toBe('4111 1111');
    expect(formatExpiry('1228')).toBe('12/28');
    expect(formatExpiry('1')).toBe('1');
  });

  it('validates card form like the server (Luhn, expiry, CVV)', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(
      validateCardForm(
        { cardNumber: '4111 1111 1111 1111', expiry: '12/28', cvv: '123' },
        now
      )
    ).toBe('');
    expect(
      validateCardForm(
        { cardNumber: '4111 1111 1111 1112', expiry: '12/28', cvv: '123' },
        now
      )
    ).toMatch(/card number/);
    expect(
      validateCardForm(
        { cardNumber: '4111111111111111', expiry: '01/20', cvv: '123' },
        now
      )
    ).toMatch(/expired/);
    expect(
      validateCardForm(
        { cardNumber: '4111111111111111', expiry: '12/28', cvv: '12' },
        now
      )
    ).toMatch(/CVV/);
  });

  it('validates UPI ids', () => {
    expect(validateUpiForm('success@mockpay')).toBe('');
    expect(validateUpiForm('failure@mockpay')).toBe('');
    expect(validateUpiForm('not-a-upi')).toMatch(/UPI/);
  });
});
