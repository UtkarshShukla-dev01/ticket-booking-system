import { describe, expect, it, vi } from 'vitest';
import {
  buildRazorpayOptions,
  isSimulatedOrder,
  loadRazorpayCheckout,
  RAZORPAY_CHECKOUT_SRC,
} from './payment.js';

describe('isSimulatedOrder', () => {
  it('treats missing/simulated orders as simulated', () => {
    expect(isSimulatedOrder(null)).toBe(true);
    expect(isSimulatedOrder({ provider: 'simulated' })).toBe(true);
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
