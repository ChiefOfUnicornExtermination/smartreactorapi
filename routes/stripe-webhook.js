const express = require('express');
const { createOrderForPayment, cancelOrdersForPayment, sendConfirmation } = require('../services/orders');

// Stripe signs the exact raw bytes, so this router must be mounted before express.json().
function createStripeWebhookRouter(options = {}) {
  const router = express.Router();

  router.post('/', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    const stripe = options.stripe || (process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null);
    const secret = options.webhookSecret || process.env.STRIPE_WEBHOOK_SECRET;
    if (!stripe || !secret) {
      return res.status(503).json({ error: 'Stripe webhook is not configured' });
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, req.get('Stripe-Signature'), secret);
    } catch (err) {
      console.error('[STRIPE_WEBHOOK] Signature verification failed:', err.message);
      return res.status(400).json({ error: 'Invalid signature' });
    }

    let conn;
    try {
      if (event.type === 'payment_intent.succeeded') {
        conn = await req.app.locals.db.getConnection();
        await handleSucceeded(conn, event.data.object);
      } else if (event.type === 'payment_intent.payment_failed') {
        conn = await req.app.locals.db.getConnection();
        const cancelled = await cancelOrdersForPayment(conn, event.data.object.id);
        console.warn(`[STRIPE_WEBHOOK] Payment failed for ${event.data.object.id}; cancelled ${cancelled} order line(s)`);
      }
      return res.json({ received: true });
    } catch (err) {
      // Non-2xx makes Stripe retry; order creation is idempotent.
      console.error('[STRIPE_WEBHOOK] Error handling', event.type, err.message);
      return res.status(500).json({ error: 'Webhook handling failed' });
    } finally {
      if (conn) conn.release();
    }
  });

  return router;
}

async function handleSucceeded(conn, paymentIntent) {
  const checkoutQuoteId = paymentIntent.metadata && paymentIntent.metadata.checkout_quote_id;
  if (!checkoutQuoteId) {
    console.warn(`[STRIPE_WEBHOOK] ${paymentIntent.id} has no checkout_quote_id; ignoring`);
    return;
  }

  const quotes = await conn.query(
    'SELECT customer_id, shipping_address_name FROM checkout_quotes WHERE id = ?',
    [checkoutQuoteId]
  );
  if (!quotes.length) {
    console.error(`[STRIPE_WEBHOOK] Checkout quote ${checkoutQuoteId} not found for ${paymentIntent.id}`);
    return;
  }

  let email = paymentIntent.receipt_email || null;
  if (!email) {
    const users = await conn.query('SELECT email FROM users WHERE id = ?', [quotes[0].customer_id]);
    if (users.length) email = users[0].email;
  }
  const customer = { name: quotes[0].shipping_address_name, email };

  try {
    const result = await createOrderForPayment(conn, { checkoutQuoteId, paymentIntent, customer });
    await sendConfirmation(result, customer);
  } catch (err) {
    // Paid but unfulfillable (mismatch, stock, ...): retrying won't help, so log for manual follow-up.
    if (err && err.code) {
      console.error(`[STRIPE_WEBHOOK] Paid intent ${paymentIntent.id} needs manual review: ${err.code}`);
      return;
    }
    throw err;
  }
}

module.exports = createStripeWebhookRouter();
module.exports.createStripeWebhookRouter = createStripeWebhookRouter;
