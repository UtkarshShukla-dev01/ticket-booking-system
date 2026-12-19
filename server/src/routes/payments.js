'use strict';

const express = require('express');

const { HttpError } = require('../utils/httpError');
const { asyncHandler } = require('../middleware/errorHandler');

/**
 * Razorpay webhook receiver: POST /api/payments/webhook
 *
 * Razorpay calls this server-to-server (no user JWT — authenticity
 * comes from the HMAC signature over the raw body, checked in the
 * payment service). It is mounted BEFORE express.json() in app.js
 * with express.raw() for this route only, because signature
 * verification needs the exact bytes Razorpay sent; the rest of
 * the API keeps normal JSON parsing.
 *
 * The webhook is the safety net for "user paid but closed the tab
 * before the browser called /payment/verify": payment.captured /
 * order.paid settle the booking here, idempotently with verify.
 */
function createPaymentsWebhookRouter(paymentService) {
  const router = express.Router();

  router.post(
    '/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    asyncHandler(async (req, res) => {
      if (!paymentService) {
        throw new HttpError(503, 'Payment webhooks are not configured');
      }
      const signature = req.get('x-razorpay-signature');
      const result = await paymentService.handleWebhook(req.body, signature);
      res.json({ data: result });
    })
  );

  return router;
}

module.exports = { createPaymentsWebhookRouter };
