// Razorpay Checkout helpers (Phase 5).
//
// The checkout script is loaded lazily, only when the server says
// the payment provider is Razorpay — simulated/demo mode never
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
  return !order || order.provider === 'simulated';
}
