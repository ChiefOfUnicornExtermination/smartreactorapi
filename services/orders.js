const crypto = require('crypto');

class OrderError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function generateOrderId() {
  return crypto.randomBytes(5).toString('hex').toUpperCase().slice(0, 8);
}

async function uniqueOrderId(conn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const orderId = generateOrderId();
    const rows = await conn.query('SELECT order_id FROM orders WHERE order_id = ? LIMIT 1', [orderId]);
    if (!rows.length) return orderId;
  }
  throw new Error('Unable to allocate a unique order id');
}

async function begin(conn) {
  if (typeof conn.beginTransaction === 'function') await conn.beginTransaction();
}
async function commit(conn) {
  if (typeof conn.commit === 'function') await conn.commit();
}
async function rollback(conn) {
  if (typeof conn.rollback === 'function') {
    try { await conn.rollback(); } catch (err) { console.error('[ORDERS] Rollback failed:', err.message); }
  }
}

// Creates the order(s) for a paid checkout quote exactly once per payment intent.
// Safe to call concurrently from the browser (/store/orders) and the Stripe webhook:
// the checkout quote row is locked, and an existing order short-circuits.
// Returns { created, orderId, quote }.
async function createOrderForPayment(conn, { checkoutQuoteId, paymentIntent, customer }) {
  await begin(conn);
  try {
    const quotes = await conn.query(
      `SELECT id, customer_id, currency, subtotal_minor, shipping_minor, tax_minor, total_minor,
              shipping_address_name, shipping_address_line1, shipping_address_line2,
              shipping_address_city, shipping_address_region, shipping_address_postal_code,
              country_code, shipping_quote_id, shipping_option_id, payment_intent_id, status
       FROM checkout_quotes WHERE id = ? FOR UPDATE`,
      [checkoutQuoteId]
    );
    if (!quotes.length) throw new OrderError('quote_not_found', 'Checkout quote not found');
    const quote = quotes[0];

    const existing = await conn.query(
      'SELECT order_id FROM orders WHERE payment = ? LIMIT 1',
      [paymentIntent.id]
    );
    if (existing.length) {
      await commit(conn);
      return { created: false, orderId: existing[0].order_id, quote };
    }

    if (quote.payment_intent_id !== paymentIntent.id) {
      throw new OrderError('payment_intent_mismatch', 'Payment does not belong to this quote');
    }
    if (Number(paymentIntent.amount) !== Number(quote.total_minor)) {
      throw new OrderError('amount_mismatch', 'Payment amount does not match quote');
    }
    if (String(paymentIntent.currency).toLowerCase() !== String(quote.currency).toLowerCase()) {
      throw new OrderError('currency_mismatch', 'Payment currency does not match quote');
    }

    const items = await conn.query(
      'SELECT product_id, quantity FROM checkout_quotes_items WHERE checkout_quote_id = ?',
      [checkoutQuoteId]
    );
    if (!items.length) throw new OrderError('empty_cart', 'Cart is empty');

    // Kept on the order so the label can be bought later (EasyPost needs shipment + rate ids).
    const options = quote.shipping_option_id
      ? await conn.query(
        'SELECT carrier_code, easypost_rate_id, easypost_shipment_id FROM shipping_options WHERE id = ?',
        [quote.shipping_option_id])
      : [];
    const option = (Array.isArray(options) && options[0]) || {};

    const orderId = await uniqueOrderId(conn);
    const address = quote.shipping_address_line1 +
      (quote.shipping_address_line2 ? ' ' + quote.shipping_address_line2 : '');

    for (const item of items) {
      // Conditional decrement keeps stock from going negative under concurrency.
      const result = await conn.query(
        'UPDATE products SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?',
        [item.quantity, item.product_id, item.quantity]
      );
      if (Number(result && result.affectedRows) !== 1) {
        throw new OrderError('stock_unavailable', `Insufficient stock for product ${item.product_id}`);
      }
      await conn.query(
        `INSERT INTO orders
         (order_id, customer_id, customer_name, customer_email,
          shipping_address, shipping_city, shipping_postalcode, shipping_country,
          payment, product_id, quantity, status, carrier_code, easypost_rate_id, easypost_shipment_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        [
          orderId, quote.customer_id, customer.name, customer.email,
          address, quote.shipping_address_city, quote.shipping_address_postal_code, quote.country_code,
          paymentIntent.id, item.product_id, item.quantity,
          option.carrier_code || null, option.easypost_rate_id || null, option.easypost_shipment_id || null
        ]
      );
    }

    await conn.query("UPDATE checkout_quotes SET status = 'completed' WHERE id = ?", [checkoutQuoteId]);
    await conn.query("UPDATE shipping_quotes SET status = 'closed' WHERE id = ?", [quote.shipping_quote_id]);
    await commit(conn);
    return { created: true, orderId, quote, items };
  } catch (err) {
    await rollback(conn);
    throw err;
  }
}

// Cancels pending orders for a failed payment and returns their stock.
async function cancelOrdersForPayment(conn, paymentIntentId) {
  await begin(conn);
  try {
    const rows = await conn.query(
      "SELECT product_id, quantity FROM orders WHERE payment = ? AND status = 'pending' FOR UPDATE",
      [paymentIntentId]
    );
    for (const row of rows) {
      await conn.query(
        'UPDATE products SET stock_quantity = stock_quantity + ? WHERE id = ?',
        [row.quantity, row.product_id]
      );
    }
    if (rows.length) {
      await conn.query("UPDATE orders SET status = 'cancelled' WHERE payment = ? AND status = 'pending'", [paymentIntentId]);
    }
    await commit(conn);
    return rows.length;
  } catch (err) {
    await rollback(conn);
    throw err;
  }
}

// Best-effort confirmation email; never fails the order.
async function sendConfirmation(result, customer) {
  if (!result.created || !customer || !customer.email) return;
  const { isEmailDeliveryConfigured, sendOrderConfirmationEmail } = require('./email');
  if (!isEmailDeliveryConfigured()) return;
  try {
    await sendOrderConfirmationEmail({
      email: customer.email,
      name: customer.name,
      orderId: result.orderId,
      currency: result.quote.currency,
      subtotalMinor: result.quote.subtotal_minor,
      shippingMinor: result.quote.shipping_minor,
      taxMinor: result.quote.tax_minor,
      totalMinor: result.quote.total_minor,
      itemCount: result.items.reduce((sum, item) => sum + Number(item.quantity), 0)
    });
  } catch (err) {
    console.error('[ORDERS] Confirmation email failed:', err.message);
  }
}

module.exports = { OrderError, createOrderForPayment, cancelOrdersForPayment, sendConfirmation };
