const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Stripe = require('stripe');
const shipping = require('../services/shipping');
const { createOrderForPayment } = require('../services/orders');
const { createStripeWebhookRouter } = require('../routes/stripe-webhook');

function withEnv(vars, fn) {
  const saved = {};
  for (const key of Object.keys(vars)) {
    saved[key] = process.env[key];
    if (vars[key] === undefined) delete process.env[key]; else process.env[key] = vars[key];
  }
  const restore = () => {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

test('production without EasyPost returns unavailable instead of mock rates', () =>
  withEnv({ NODE_ENV: 'production', EASYPOST_API_KEY: undefined }, async () => {
    const result = await shipping.getShippingOptionsForRoute({}, {});
    assert.equal(result.available, false);
    assert.deepEqual(result.carriers, []);
  }));

test('development without EasyPost still returns mock rates', () =>
  withEnv({ NODE_ENV: 'development', EASYPOST_API_KEY: undefined }, async () => {
    const result = await shipping.getShippingOptionsForRoute({}, {});
    assert.equal(result.available, true);
    assert(result.carriers.length > 0);
  }));

test('production refuses the test warehouse when WAREHOUSE_* is unset', () =>
  withEnv({ NODE_ENV: 'production', WAREHOUSE_US_NAME: undefined, WAREHOUSE_US_ADDRESS_LINE1: undefined }, async () => {
    assert.throws(() => shipping.getWarehouseForCountry('US'), /not configured/);
  }));

function orderConn({ quote, existing = [], items = [], stock = 1 }) {
  const calls = [];
  return {
    calls,
    async beginTransaction() { calls.push('begin'); },
    async commit() { calls.push('commit'); },
    async rollback() { calls.push('rollback'); },
    async query(sql, params) {
      calls.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
      if (sql.includes('FROM checkout_quotes WHERE id')) return quote ? [quote] : [];
      if (sql.includes('SELECT order_id FROM orders WHERE payment')) return existing;
      if (sql.includes('SELECT order_id FROM orders WHERE order_id')) return [];
      if (sql.includes('FROM checkout_quotes_items')) return items;
      if (sql.includes('UPDATE products SET stock_quantity = stock_quantity -')) return { affectedRows: stock };
      return { affectedRows: 1 };
    }
  };
}

const baseQuote = {
  customer_id: 7, currency: 'EUR', subtotal_minor: 1000, shipping_minor: 200, tax_minor: 0, total_minor: 1200,
  shipping_address_name: 'A', shipping_address_line1: 'Street', shipping_address_line2: null,
  shipping_address_city: 'City', shipping_address_postal_code: '1', country_code: 'FR',
  shipping_quote_id: 'sq_1', payment_intent_id: 'pi_1', status: 'payment_processing'
};
const intent = { id: 'pi_1', amount: 1200, currency: 'eur' };
const customer = { name: 'A', email: 'a@example.com' };

test('createOrderForPayment creates an order once and commits', async () => {
  const conn = orderConn({ quote: baseQuote, items: [{ product_id: 1, quantity: 2 }] });
  const result = await createOrderForPayment(conn, { checkoutQuoteId: 'cq_1', paymentIntent: intent, customer });
  assert.equal(result.created, true);
  assert.match(result.orderId, /^[0-9A-F]{8}$/);
  assert(conn.calls.includes('INSERT INTO orders'));
  assert.equal(conn.calls.at(-1), 'commit');
});

test('createOrderForPayment is idempotent for an existing payment', async () => {
  const conn = orderConn({ quote: baseQuote, existing: [{ order_id: 'ABCD1234' }] });
  const result = await createOrderForPayment(conn, { checkoutQuoteId: 'cq_1', paymentIntent: intent, customer });
  assert.deepEqual([result.created, result.orderId], [false, 'ABCD1234']);
  assert(!conn.calls.includes('INSERT INTO orders'));
});

test('createOrderForPayment rejects intents from another quote and rolls back', async () => {
  const conn = orderConn({ quote: baseQuote, items: [{ product_id: 1, quantity: 1 }] });
  await assert.rejects(
    createOrderForPayment(conn, { checkoutQuoteId: 'cq_1', paymentIntent: { ...intent, id: 'pi_other' }, customer }),
    { code: 'payment_intent_mismatch' }
  );
  assert.equal(conn.calls.at(-1), 'rollback');
});

test('createOrderForPayment fails and rolls back when stock is gone', async () => {
  const conn = orderConn({ quote: baseQuote, items: [{ product_id: 1, quantity: 1 }], stock: 0 });
  await assert.rejects(
    createOrderForPayment(conn, { checkoutQuoteId: 'cq_1', paymentIntent: intent, customer }),
    { code: 'stock_unavailable' }
  );
  assert(!conn.calls.includes('INSERT INTO orders'));
  assert.equal(conn.calls.at(-1), 'rollback');
});

const stripe = Stripe('sk_test_dummy');
const webhookSecret = 'whsec_test';

async function postWebhook(conn, payload, { sign = true } = {}) {
  const app = express();
  app.locals.db = { getConnection: async () => conn };
  app.use('/hook', createStripeWebhookRouter({ stripe, webhookSecret }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const body = JSON.stringify(payload);
    const headers = { 'Content-Type': 'application/json' };
    if (sign) headers['Stripe-Signature'] = stripe.webhooks.generateTestHeaderString({ payload: body, secret: webhookSecret });
    return await fetch(`http://127.0.0.1:${server.address().port}/hook`, { method: 'POST', headers, body });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('webhook rejects a bad signature', async () => {
  const res = await postWebhook(orderConn({}), { id: 'evt_1', type: 'payment_intent.succeeded' }, { sign: false });
  assert.equal(res.status, 400);
});

test('webhook payment_intent.succeeded creates the order', async () => {
  const conn = orderConn({ quote: baseQuote, items: [{ product_id: 1, quantity: 1 }] });
  conn.release = () => {};
  const origQuery = conn.query;
  conn.query = async (sql, params) => {
    if (sql.includes('SELECT customer_id, shipping_address_name')) return [baseQuote];
    if (sql.includes('FROM users')) return [{ email: 'a@example.com' }];
    return origQuery(sql, params);
  };
  const res = await postWebhook(conn, {
    id: 'evt_2', object: 'event', type: 'payment_intent.succeeded',
    data: { object: { ...intent, object: 'payment_intent', metadata: { checkout_quote_id: 'cq_1' } } }
  });
  assert.equal(res.status, 200);
  assert(conn.calls.includes('INSERT INTO orders'));
});


test('createOrderForPayment copies EasyPost ids from the selected shipping option', async () => {
  const conn = orderConn({ quote: { ...baseQuote, shipping_option_id: 'so_1' }, items: [{ product_id: 1, quantity: 1 }] });
  const origQuery = conn.query;
  let insertParams;
  conn.query = async (sql, params) => {
    if (sql.includes('FROM shipping_options')) {
      return [{ carrier_code: 'USPS', easypost_rate_id: 'rate_1', easypost_shipment_id: 'shp_1' }];
    }
    if (sql.includes('INSERT INTO orders')) insertParams = params;
    return origQuery(sql, params);
  };
  await createOrderForPayment(conn, { checkoutQuoteId: 'cq_1', paymentIntent: intent, customer });
  assert.deepEqual(insertParams.slice(-3), ['USPS', 'rate_1', 'shp_1']);
});

async function withStoreOrders(queryFn, run) {
  const jwt = require('jsonwebtoken');
  const { JWT_SECRET } = require('../middleware/auth');
  const store = require('../routes/store');
  const app = express();
  app.locals.db = { getConnection: async () => ({ query: queryFn, release() {} }) };
  app.use('/store', store);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    await run(`http://127.0.0.1:${server.address().port}/store`, { Authorization: `Bearer ${jwt.sign({ user_id: 7 }, JWT_SECRET)}` });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const orderRow = (productId, quantity) => ({
  order_id: 'ABCD1234', status: 'pending', created_at: '2026-01-01', customer_name: 'A',
  shipping_address: 'Street', shipping_city: 'City', shipping_postalcode: '1', shipping_country: 'FR',
  carrier_code: 'USPS', tracking_code: null, tracking_url: null, product_id: productId, quantity
});

test('GET /store/orders/:id returns only the caller\'s order, grouped by lines', async () => {
  let params;
  await withStoreOrders(async (sql, p) => { params = p; return [orderRow(1, 2), orderRow(2, 1)]; }, async (url, headers) => {
    const res = await fetch(`${url}/orders/ABCD1234`, { headers });
    const { order } = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(params, ['ABCD1234', 7]);
    assert.equal(order.items.length, 2);
    assert.equal(order.shipping.carrier_code, 'USPS');
  });
});

test('GET /store/orders/:id is 404 for another user\'s or unknown order', async () => {
  await withStoreOrders(async () => [], async (url, headers) => {
    assert.equal((await fetch(`${url}/orders/NOPE`, { headers })).status, 404);
  });
});

test('GET /store/orders lists the caller\'s orders grouped by order_id', async () => {
  await withStoreOrders(async () => [orderRow(1, 1), orderRow(2, 1), { ...orderRow(1, 1), order_id: 'ZZZZ0000' }], async (url, headers) => {
    const { orders } = await (await fetch(`${url}/orders`, { headers })).json();
    assert.deepEqual(orders.map(o => o.items.length), [2, 1]);
  });
});
