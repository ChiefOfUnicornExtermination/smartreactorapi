const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { getProducts, requestCountry, requestLanguage, findStockShortage, stockError } = require('../services/store-products');
const {
  generateQuoteId,
  validateShippingAddress,
  getShippingOptionsForRoute,
  getWarehouseForCountry,
  calculateTax,
  getQuoteExpiresAt,
  getCheckoutQuoteExpiresAt,
  isQuoteExpired
} = require('../services/shipping');
const { OrderError, createOrderForPayment, sendConfirmation } = require('../services/orders');

let stripe;
if (process.env.STRIPE_SECRET_KEY) {
  stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
}

const router = express.Router();

async function readProducts(req, res, productId) {
  const country = requestCountry(req.query.country);
  if (!country) return res.status(400).json({ error: 'country must be a two-letter country code' });
  const language = requestLanguage(req);
  res.vary('Accept-Language');
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const products = await getProducts(conn, language, country, productId);
    if (productId !== undefined) {
      if (!products.length) return res.status(404).json({ error: 'Product not found' });
      return res.json({ product: products[0] });
    }
    return res.json({ products });
  } catch (err) {
    console.error('[STORE_PRODUCTS] Error:', err.message);
    return res.status(500).json({ error: 'Unable to load products' });
  } finally {
    if (conn) conn.release();
  }
}

router.get('/products', (req, res) => readProducts(req, res));
router.get('/products/:product_id', (req, res) => readProducts(req, res, req.params.product_id));

router.post('/quote', authMiddleware, async (req, res) => {
  const { country: countryInput, items } = req.body || {};
  const country = countryInput === undefined ? null : requestCountry(countryInput);
  if (!country) return res.status(400).json({ error: 'country must be a two-letter country code' });
  if (!Array.isArray(items) || !items.length || items.length > 100 ||
      items.some(item => !item || !Number.isSafeInteger(item.product_id) || item.product_id <= 0 ||
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.quantity > 10000) ||
      new Set(items.map(item => item.product_id)).size !== items.length) {
    return res.status(400).json({ error: 'items must contain unique product IDs and positive quantities' });
  }
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const products = await getProducts(conn, requestLanguage(req), country);
    const byId = new Map(products.map(product => [product.id, product]));
    let currency = null;
    let subtotal = 0;
    const lines = [];
    for (const item of items) {
      const product = byId.get(item.product_id);
      if (!product || product.amount_minor === null) {
        return res.status(400).json({ error: `No price available for product ${item.product_id}` });
      }
      const shortage = findStockShortage([item], byId);
      if (shortage) return res.status(400).json(stockError(shortage));
      if (currency && currency !== product.currency) {
        return res.status(400).json({ error: 'Products resolve to different currencies for this country' });
      }
      currency = product.currency;
      const lineTotal = product.amount_minor * item.quantity;
      subtotal += lineTotal;
      if (!Number.isSafeInteger(subtotal)) {
        return res.status(400).json({ error: 'Order subtotal is too large' });
      }
      lines.push({ product_id: product.id, quantity: item.quantity, unit_amount_minor: product.amount_minor, amount_minor: lineTotal });
    }
    return res.json({
      country, currency, items: lines, subtotal_minor: subtotal,
      shipping_minor: null, tax_minor: null, total_minor: null, checkout_available: false
    });
  } catch (err) {
    console.error('[STORE_QUOTE] Error:', err.message);
    return res.status(500).json({ error: 'Unable to calculate product subtotal' });
  } finally {
    if (conn) conn.release();
  }
});

// Checkout endpoints: shipping quotes and payment
router.post('/shipping-quotes', authMiddleware, async (req, res) => {
  const { items, shipping_address } = req.body || {};
  const userId = req.user.user_id;

  // Validate inputs
  if (!Array.isArray(items) || !items.length || items.length > 100) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }
  if (items.some(item => !item || !Number.isSafeInteger(item.product_id) || item.product_id <= 0 ||
      !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.quantity > 10000)) {
    return res.status(400).json({ error: 'Each item must have positive product_id and quantity' });
  }
  if (new Set(items.map(item => item.product_id)).size !== items.length) {
    return res.status(400).json({ error: 'Duplicate product IDs in cart' });
  }

  const addressValidation = validateShippingAddress(shipping_address);
  if (!addressValidation.valid) {
    return res.status(400).json({ error: 'Invalid shipping address', fields: addressValidation.errors });
  }

  const country = requestCountry(shipping_address.country);
  if (!country) {
    return res.status(400).json({ error: 'Invalid country code' });
  }

  let conn;
  try {
    conn = await req.app.locals.db.getConnection();

    // Get products and validate prices/stock
    const products = await getProducts(conn, requestLanguage(req), country);
    const byId = new Map(products.map(product => [product.id, product]));
    let currency = null;
    let subtotal = 0;
    const cartLines = [];

    for (const item of items) {
      const product = byId.get(item.product_id);
      if (!product || product.amount_minor === null) {
        return res.status(400).json({
          error: `No price available for product ${item.product_id}`,
          code: 'product_pricing_error'
        });
      }
      const shortage = findStockShortage([item], byId);
      if (shortage) return res.status(400).json(stockError(shortage));
      if (currency && currency !== product.currency) {
        return res.status(400).json({
          error: 'Products resolve to different currencies for this country',
          code: 'mixed_currencies'
        });
      }
      currency = product.currency;
      const lineTotal = product.amount_minor * item.quantity;
      subtotal += lineTotal;
      if (!Number.isSafeInteger(subtotal)) {
        return res.status(400).json({ error: 'Order subtotal is too large' });
      }
      cartLines.push({
        product_id: product.id,
        quantity: item.quantity,
        unit_amount_minor: product.amount_minor
      });
    }

    // Generate shipping quote ID
    const quoteId = generateQuoteId('sq');
    const expiresAt = getQuoteExpiresAt();

    // Create shipping quote
    await conn.query(
      `INSERT INTO shipping_quotes 
       (id, customer_id, currency, subtotal_minor, country_code,
        shipping_address_name, shipping_address_line1, shipping_address_line2,
        shipping_address_city, shipping_address_region, shipping_address_postal_code,
        expires_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      [
        quoteId, userId, currency, subtotal, country,
        shipping_address.name, shipping_address.address_line1, shipping_address.address_line2 || null,
        shipping_address.city, shipping_address.region || null, shipping_address.postal_code,
        expiresAt
      ]
    );

    // Insert cart items
    for (const line of cartLines) {
      await conn.query(
        `INSERT INTO shipping_quotes_items (shipping_quote_id, product_id, quantity, unit_amount_minor)
         VALUES (?, ?, ?, ?)`,
        [quoteId, line.product_id, line.quantity, line.unit_amount_minor]
      );
    }

    // Get warehouse for destination country
    let warehouse;
    try {
      warehouse = getWarehouseForCountry(country);
    } catch (err) {
      return res.status(400).json({
        error: `Shipping not available for country: ${country}`,
        code: 'shipping_unavailable'
      });
    }

    // Get shipping options from EasyPost
    const shippingResult = await getShippingOptionsForRoute(warehouse, shipping_address);
    
    if (!shippingResult.available) {
      return res.status(400).json({
        error: shippingResult.message || 'Unable to calculate shipping rates',
        code: 'shipping_unavailable'
      });
    }

    // Create shipping option records and prepare response
    const responseOptions = [];
    for (const option of shippingResult.carriers) {
      await conn.query(
        `INSERT INTO shipping_options 
         (id, shipping_quote_id, carrier_code, service_code, label, shipping_minor, 
          estimated_delivery_min_days, estimated_delivery_max_days, easypost_rate_id, easypost_shipment_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          option.id, quoteId, option.carrier_code, option.service_code, option.label, option.shipping_minor,
          option.estimated_delivery_min_days, option.estimated_delivery_max_days, option.easypost_rate_id,
          shippingResult.shipment_id || null
        ]
      );
      responseOptions.push({
        id: option.id,
        carrier_code: option.carrier_code,
        label: option.label,
        shipping_minor: option.shipping_minor,
        estimated_delivery_min_days: option.estimated_delivery_min_days,
        estimated_delivery_max_days: option.estimated_delivery_max_days
      });
    }

    return res.json({
      shipping_quote_id: quoteId,
      expires_at: expiresAt.toISOString(),
      currency,
      subtotal_minor: subtotal,
      shipping_options: responseOptions
    });
  } catch (err) {
    console.error('[STORE_SHIPPING_QUOTES] Error:', err.message);
    return res.status(500).json({ error: 'Unable to calculate shipping quotes' });
  } finally {
    if (conn) conn.release();
  }
});

router.post('/shipping-quotes/:shipping_quote_id/select', authMiddleware, async (req, res) => {
  const { shipping_option_id } = req.body || {};
  const { shipping_quote_id } = req.params;
  const userId = req.user.user_id;

  if (!shipping_option_id || typeof shipping_option_id !== 'string') {
    return res.status(400).json({ error: 'shipping_option_id is required' });
  }

  let conn;
  try {
    conn = await req.app.locals.db.getConnection();

    // Get shipping quote and verify ownership and expiration
    const quotes = await conn.query(
      `SELECT id, customer_id, expires_at, currency, subtotal_minor, country_code,
              shipping_address_name, shipping_address_line1, shipping_address_line2,
              shipping_address_city, shipping_address_region, shipping_address_postal_code
       FROM shipping_quotes WHERE id = ?`,
      [shipping_quote_id]
    );

    if (!quotes.length) {
      return res.status(404).json({ error: 'Shipping quote not found' });
    }

    const quote = quotes[0];
    if (quote.customer_id !== userId) {
      return res.status(403).json({ error: 'Not authorized to access this quote' });
    }

    if (isQuoteExpired(quote.expires_at)) {
      return res.status(400).json({
        error: 'Shipping quote has expired',
        code: 'quote_expired'
      });
    }

    // Get shipping option and verify it belongs to this quote
    const options = await conn.query(
      `SELECT id, shipping_quote_id, shipping_minor, carrier_code
       FROM shipping_options WHERE id = ?`,
      [shipping_option_id]
    );

    if (!options.length) {
      return res.status(404).json({ error: 'Shipping option not found' });
    }

    const option = options[0];
    if (option.shipping_quote_id !== shipping_quote_id) {
      return res.status(400).json({ error: 'Shipping option does not belong to this quote' });
    }

    // Calculate tax
    const subtotalWithShipping = quote.subtotal_minor + option.shipping_minor;
    const tax = calculateTax(quote.country_code, subtotalWithShipping);
    const total = subtotalWithShipping + tax;

    // Create checkout quote
    const checkoutQuoteId = generateQuoteId('cq');
    const checkoutExpiresAt = getCheckoutQuoteExpiresAt();

    await conn.query(
      `INSERT INTO checkout_quotes
       (id, customer_id, shipping_quote_id, shipping_option_id, currency,
        subtotal_minor, shipping_minor, tax_minor, total_minor, country_code,
        shipping_address_name, shipping_address_line1, shipping_address_line2,
        shipping_address_city, shipping_address_region, shipping_address_postal_code,
        expires_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      [
        checkoutQuoteId, userId, shipping_quote_id, shipping_option_id, quote.currency,
        quote.subtotal_minor, option.shipping_minor, tax, total, quote.country_code,
        quote.shipping_address_name, quote.shipping_address_line1, quote.shipping_address_line2,
        quote.shipping_address_city, quote.shipping_address_region, quote.shipping_address_postal_code,
        checkoutExpiresAt
      ]
    );

    // Copy cart items to checkout quote
    const items = await conn.query(
      `SELECT product_id, quantity, unit_amount_minor FROM shipping_quotes_items WHERE shipping_quote_id = ?`,
      [shipping_quote_id]
    );

    for (const item of items) {
      await conn.query(
        `INSERT INTO checkout_quotes_items (checkout_quote_id, product_id, quantity, unit_amount_minor)
         VALUES (?, ?, ?, ?)`,
        [checkoutQuoteId, item.product_id, item.quantity, item.unit_amount_minor]
      );
    }

    return res.json({
      checkout_quote_id: checkoutQuoteId,
      expires_at: checkoutExpiresAt.toISOString(),
      currency: quote.currency,
      subtotal_minor: quote.subtotal_minor,
      shipping_minor: option.shipping_minor,
      tax_minor: tax,
      total_minor: total
    });
  } catch (err) {
    console.error('[STORE_SHIPPING_SELECT] Error:', err.message);
    return res.status(500).json({ error: 'Unable to process shipping selection' });
  } finally {
    if (conn) conn.release();
  }
});

router.post('/payment-intent', authMiddleware, async (req, res) => {
  const { checkout_quote_id } = req.body || {};
  const userId = req.user.user_id;
  const idempotencyKey = req.get('Idempotency-Key');

  if (!stripe) {
    return res.status(503).json({ error: 'Payment processing is not configured' });
  }

  if (!checkout_quote_id || typeof checkout_quote_id !== 'string') {
    return res.status(400).json({ error: 'checkout_quote_id is required' });
  }

  let conn;
  try {
    conn = await req.app.locals.db.getConnection();

    // Get checkout quote and verify ownership and expiration
    const quotes = await conn.query(
      `SELECT id, customer_id, expires_at, currency, total_minor, payment_intent_id, status
       FROM checkout_quotes WHERE id = ?`,
      [checkout_quote_id]
    );

    if (!quotes.length) {
      return res.status(404).json({ error: 'Checkout quote not found' });
    }

    const quote = quotes[0];
    if (quote.customer_id !== userId) {
      return res.status(403).json({ error: 'Not authorized to access this quote' });
    }

    if (isQuoteExpired(quote.expires_at)) {
      return res.status(400).json({
        error: 'Checkout quote has expired',
        code: 'quote_expired'
      });
    }

    // If payment intent already exists, return it
    if (quote.status === 'completed') {
      return res.status(409).json({ error: 'Checkout quote has already been completed', code: 'quote_completed' });
    }
    // Re-check stock right before taking payment; the order step still decrements atomically.
    const stockRows = await conn.query(
      `SELECT i.product_id, i.quantity, p.stock_quantity
       FROM checkout_quotes_items i LEFT JOIN products p ON p.id = i.product_id
       WHERE i.checkout_quote_id = ?`,
      [checkout_quote_id]
    );
    const stockById = new Map(stockRows.map(r => [r.product_id, r]));
    const shortage = findStockShortage(
      stockRows.map(r => ({ product_id: r.product_id, quantity: r.quantity })), stockById);
    if (shortage) return res.status(409).json(stockError(shortage));

    if (quote.payment_intent_id) {
      try {
        const existingIntent = await stripe.paymentIntents.retrieve(quote.payment_intent_id);
        return res.json({
          clientSecret: existingIntent.client_secret,
          intentId: existingIntent.id,
          currency: quote.currency.toUpperCase(),
          amount_minor: quote.total_minor
        });
      } catch (err) {
        console.error('[STRIPE] Failed to retrieve existing payment intent:', err.message);
        return res.status(500).json({ error: 'Failed to retrieve payment intent' });
      }
    }

    // Create new payment intent
    try {
      const intentOptions = {
        amount: quote.total_minor,
        currency: quote.currency.toLowerCase(),
        payment_method_types: ['card'],
        metadata: {
          checkout_quote_id,
          user_id: String(userId),
          customer_id: String(userId)
        }
      };

      const requestOptions = idempotencyKey ? { idempotencyKey } : undefined;
      const paymentIntent = await stripe.paymentIntents.create(intentOptions, requestOptions);

      // Store payment_intent_id in checkout quote
      await conn.query(
        `UPDATE checkout_quotes SET payment_intent_id = ?, status = 'payment_processing'
         WHERE id = ?`,
        [paymentIntent.id, checkout_quote_id]
      );

      return res.json({
        clientSecret: paymentIntent.client_secret,
        intentId: paymentIntent.id,
        currency: quote.currency.toUpperCase(),
        amount_minor: quote.total_minor
      });
    } catch (err) {
      console.error('[STRIPE] Failed to create payment intent:', err.message);
      return res.status(500).json({ error: 'Failed to create payment intent' });
    }
  } catch (err) {
    console.error('[STORE_PAYMENT_INTENT] Error:', err.message);
    return res.status(500).json({ error: 'Unable to create payment intent' });
  } finally {
    if (conn) conn.release();
  }
});

router.post('/orders', authMiddleware, async (req, res) => {
  const { checkout_quote_id, payment_intent_id, customer } = req.body || {};
  const userId = req.user.user_id;

  if (!stripe) {
    return res.status(503).json({ error: 'Payment processing is not configured' });
  }

  if (!checkout_quote_id || !payment_intent_id || !customer) {
    return res.status(400).json({ error: 'checkout_quote_id, payment_intent_id, and customer are required' });
  }

  if (!customer.name || !customer.email) {
    return res.status(400).json({ error: 'customer.name and customer.email are required' });
  }

  let conn;
  try {
    conn = await req.app.locals.db.getConnection();

    // Get checkout quote and verify ownership
    const quotes = await conn.query(
      `SELECT id, customer_id, expires_at, currency, subtotal_minor, shipping_minor, tax_minor, total_minor,
              shipping_address_name, shipping_address_line1, shipping_address_line2,
              shipping_address_city, shipping_address_region, shipping_address_postal_code, country_code
       FROM checkout_quotes WHERE id = ?`,
      [checkout_quote_id]
    );

    if (!quotes.length) {
      return res.status(404).json({ error: 'Checkout quote not found' });
    }

    const quote = quotes[0];
    if (quote.customer_id !== userId) {
      return res.status(403).json({ error: 'Not authorized to access this quote' });
    }

    if (isQuoteExpired(quote.expires_at)) {
      return res.status(400).json({
        error: 'Checkout quote has expired',
        code: 'quote_expired'
      });
    }

    // Verify payment intent with Stripe
    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.retrieve(payment_intent_id);
    } catch (err) {
      console.error('[STRIPE] Failed to retrieve payment intent:', err.message);
      return res.status(400).json({
        error: 'Invalid payment intent',
        code: 'invalid_payment_intent'
      });
    }

    // Verify payment succeeded and amount matches
    if (paymentIntent.status !== 'succeeded') {
      return res.status(400).json({
        error: 'Payment has not been completed',
        code: 'payment_not_succeeded'
      });
    }

    if (paymentIntent.amount !== quote.total_minor) {
      console.error(`[STRIPE] Amount mismatch: payment=${paymentIntent.amount}, quote=${quote.total_minor}`);
      return res.status(400).json({
        error: 'Payment amount does not match quote',
        code: 'amount_mismatch'
      });
    }

    if (paymentIntent.currency !== quote.currency.toLowerCase()) {
      return res.status(400).json({
        error: 'Payment currency does not match quote',
        code: 'currency_mismatch'
      });
    }

    // Check if order already exists for this payment intent (idempotency)
    const existingOrders = await conn.query(
      `SELECT id, order_id FROM orders WHERE payment = ? LIMIT 1`,
      [payment_intent_id]
    );

    if (existingOrders.length) {
      return res.status(200).json({
        status: 'success',
        order_id: existingOrders[0].order_id,
        message: 'Order already created for this payment'
      });
    }

    let result;
    try {
      result = await createOrderForPayment(conn, { checkoutQuoteId: checkout_quote_id, paymentIntent, customer });
    } catch (err) {
      if (err instanceof OrderError) {
        return res.status(err.code === 'quote_not_found' ? 404 : 400).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (!result.created) {
      return res.status(200).json({
        status: 'success',
        order_id: result.orderId,
        message: 'Order already created for this payment'
      });
    }

    sendConfirmation(result, customer);

    return res.status(201).json({
      status: 'success',
      order_id: result.orderId
    });
  } catch (err) {
    console.error('[STORE_ORDERS] Error:', err.message);
    return res.status(500).json({ error: 'Unable to create order' });
  } finally {
    if (conn) conn.release();
  }
});

function presentOrder(rows) {
  const first = rows[0];
  return {
    order_id: first.order_id,
    status: first.status,
    created_at: first.created_at,
    customer_name: first.customer_name,
    shipping: {
      address: first.shipping_address,
      city: first.shipping_city,
      postal_code: first.shipping_postalcode,
      country: first.shipping_country,
      carrier_code: first.carrier_code || null,
      tracking_code: first.tracking_code || null,
      tracking_url: first.tracking_url || null
    },
    items: rows.map(row => ({ product_id: row.product_id, quantity: row.quantity }))
  };
}

const ORDER_COLUMNS = `order_id, status, created_at, customer_name, shipping_address, shipping_city,
  shipping_postalcode, shipping_country, carrier_code, tracking_code, tracking_url, product_id, quantity`;

router.get('/orders', authMiddleware, async (req, res) => {
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const rows = await conn.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE customer_id = ? ORDER BY created_at DESC, id`,
      [req.user.user_id]
    );
    const grouped = new Map();
    for (const row of rows) {
      if (!grouped.has(row.order_id)) grouped.set(row.order_id, []);
      grouped.get(row.order_id).push(row);
    }
    return res.json({ orders: [...grouped.values()].map(presentOrder) });
  } catch (err) {
    console.error('[STORE_ORDERS_LIST] Error:', err.message);
    return res.status(500).json({ error: 'Unable to load orders' });
  } finally {
    if (conn) conn.release();
  }
});

router.get('/orders/:order_id', authMiddleware, async (req, res) => {
  let conn;
  try {
    conn = await req.app.locals.db.getConnection();
    const rows = await conn.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE order_id = ? AND customer_id = ? ORDER BY id`,
      [req.params.order_id, req.user.user_id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Order not found' });
    return res.json({ order: presentOrder(rows) });
  } catch (err) {
    console.error('[STORE_ORDER_GET] Error:', err.message);
    return res.status(500).json({ error: 'Unable to load order' });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
