// Razorpay Checkout helpers (Phase 5).
//
// The checkout script is loaded lazily, only when the server says
// the payment provider is Razorpay — mock/demo mode never
// touches Razorpay. No secret keys exist on the client: the server
// returns the public key id with the order, and the server verifies
// the payment signature after checkout. The browser's word that a
// payment succeeded is never trusted on its own.

export const RAZORPAY_CHECKOUT_SRC =
  'https://checkout.razorpay.com/v1/checkout.js';

let checkoutScriptPromise = null;

/**
 * Load Razorpay Checkout.js once. Resolves with the global
 * Razorpay constructor; rejects if the script cannot load
 * (offline/blocked), so the page can show a retry message while
 * the seat hold countdown keeps running.
 */
export function loadRazorpayCheckout(doc = document, win = window) {
  if (win.Razorpay) return Promise.resolve(win.Razorpay);
  if (checkoutScriptPromise) return checkoutScriptPromise;

  checkoutScriptPromise = new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = RAZORPAY_CHECKOUT_SRC;
    script.async = true;
    script.onload = () => {
      if (win.Razorpay) resolve(win.Razorpay);
      else {
        checkoutScriptPromise = null;
        reject(new Error('Razorpay Checkout failed to initialise'));
      }
    };
    script.onerror = () => {
      checkoutScriptPromise = null;
      reject(new Error('Could not load Razorpay Checkout'));
    };
    doc.body.appendChild(script);
  });
  return checkoutScriptPromise;
}

/**
 * Build the options object for `new Razorpay(options).open()`.
 * Amount/order/key all come from our server's order response.
 * onSuccess receives Razorpay's { razorpay_order_id,
 * razorpay_payment_id, razorpay_signature } for server verify.
 */
export function buildRazorpayOptions({ order, user, onSuccess, onDismiss }) {
  return {
    key: order.keyId,
    amount: order.amount,
    currency: order.currency,
    order_id: order.orderId,
    name: 'CineBook',
    description: `Movie tickets (booking #${order.bookingId})`,
    prefill: {
      name: user?.name || '',
      email: user?.email || '',
    },
    theme: { color: '#e50914' },
    handler: onSuccess,
    modal: {
      ondismiss: onDismiss,
    },
  };
}

export function isSimulatedOrder(order) {
  // Legacy name kept for older callers: true when Razorpay is not
  // the provider (mock gateway, or order not loaded yet).
  return !order || order.provider !== 'razorpay';
}

/* ---------------- Mock gateway (demo) ----------------
 * When the server has no Razorpay keys it returns provider 'mock'
 * and checkout routes to our own gateway page with deterministic
 * test credentials. These helpers mirror the server rules for
 * instant feedback; the server re-validates everything. */

export const MOCK_TEST_CREDENTIALS = {
  successCard: '4111 1111 1111 1111',
  declinedCard: '4000 0000 0000 0002',
  insufficientFundsCard: '4000 0000 0000 9995',
  successUpi: 'success@mockpay',
  failureUpi: 'failure@mockpay',
};

export function isMockOrder(order) {
  return Boolean(order) && order.provider === 'mock';
}

// "4111111111111111" -> "4111 1111 1111 1111" (max 19 digits).
export function formatCardNumber(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

// "1228" -> "12/28".
export function formatExpiry(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

export function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** Returns an error message, or '' when the card form is valid. */
export function validateCardForm({ cardNumber, expiry, cvv }, now = new Date()) {
  const digits = String(cardNumber || '').replace(/\D/g, '');
  if (!/^\d{13,19}$/.test(digits) || !luhnValid(digits)) {
    return 'Enter a valid card number';
  }
  const match = String(expiry || '').match(/^(\d{2})\/(\d{2})$/);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 12) {
    return 'Enter expiry as MM/YY';
  }
  const endOfExpiryMonth = new Date(
    Date.UTC(2000 + Number(match[2]), Number(match[1]), 1)
  );
  if (endOfExpiryMonth <= now) return 'This card has expired';
  if (!/^\d{3}$/.test(String(cvv || ''))) return 'Enter the 3-digit CVV';
  return '';
}

export function validateUpiForm(upiId) {
  return /^[a-z0-9._-]{2,}@[a-z]{2,}$/i.test(String(upiId || '').trim())
    ? ''
    : 'Enter a valid UPI id, e.g. success@mockpay';
}
