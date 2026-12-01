const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middleware/auth');
const store = require('../routes/store');

const userId = 7;
const token = jwt.sign({ user_id: userId }, JWT_SECRET);

function mockConn(options = {}) {
  const { countries = [{ currency: 'EUR' }], products = [], images = [], shipping = {} } = options;
  const calls = [];
  let releases = 0;

  return {
    async query(sql, params) {
      calls.push({ sql, params });

      // Country lookup
      if (sql.includes('FROM store_countries')) return countries;

      // Product data
      if (sql.includes('FROM products p')) return products;

      // Product images
      if (sql.includes('FROM product_images')) return images;

      // Shipping quotes insert
      if (sql.includes('INSERT INTO shipping_quotes')) return { affectedRows: 1 };
      if (sql.includes('INSERT INTO shipping_quotes_items')) return { affectedRows: 1 };
      if (sql.includes('INSERT INTO shipping_options')) return { affectedRows: 1 };

      // Shipping quotes select
      if (sql.includes('SELECT id, customer_id, expires_at') && sql.includes('shipping_quotes')) {
        return shipping.quotes || [];
      }

      // Shipping options select
      if (sql.includes('SELECT id, shipping_quote_id, shipping_minor')) {
        return shipping.options || [];
      }

      // Shipping quotes items
      if (sql.includes('SELECT product_id, quantity, unit_amount_minor FROM shipping_quotes_items')) {
        return shipping.items || [];
      }

      // Checkout quotes
      if (sql.includes('INSERT INTO checkout_quotes')) return { affectedRows: 1 };
      if (sql.includes('INSERT INTO checkout_quotes_items')) return { affectedRows: 1 };
      if (sql.includes('SELECT id, customer_id, expires_at, currency, total_minor')) {
        return shipping.checkoutQuotes || [];
      }

      // Update checkout/shipping quotes
      if (sql.includes('UPDATE checkout_quotes') || sql.includes('UPDATE shipping_quotes')) {
        return { affectedRows: 1 };
      }

      // Orders
      if (sql.includes('INSERT INTO orders')) return { affectedRows: 1 };
      if (sql.includes('UPDATE products SET stock_quantity')) return { affectedRows: 1 };
      if (sql.includes('SELECT id, order_id FROM orders WHERE payment')) return shipping.existingOrders || [];
      if (sql.includes('SELECT product_id, quantity FROM checkout_quotes_items')) {
        return shipping.checkoutItems || [];
      }
      if (sql.includes('SELECT shipping_quote_id FROM checkout_quotes')) {
        return shipping.shippingQuoteRef || [];
      }

      throw new Error(`Unexpected query: ${sql.substring(0, 80)}`);
    },

    release() { releases++; }
  };
}

async function withStore(run, mockOptions = {}) {
  const app = express();
  app.use(express.json());

  const conn = mockConn(mockOptions);
  app.locals.db = { getConnection: async () => conn };
  app.use('/store', store);

  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });

  const url = `http://127.0.0.1:${server.address().port}/store`;
  try {
    return await run(url, conn);
  } finally {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
}

function productRow(overrides = {}) {
  return {
    id: 1, name: 'Product', description: 'Description', language: 'en',
    is_new: 0, featured_order: null, stock_quantity: 10,
    currency: 'EUR', amount_minor: 3200, ...overrides
  };
}

test('POST /store/shipping-quotes validates address', async () => {
  await withStore(async (url) => {
    const res = await fetch(`${url}/shipping-quotes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ product_id: 1, quantity: 1 }],
        shipping_address: { name: 'John', address_line1: 'Street', city: 'City' }
        // Missing postal_code and country
      })
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert(data.error.includes('Invalid shipping address'));
  });
});

test('POST /store/shipping-quotes requires authentication', async () => {
  await withStore(async (url) => {
    const res = await fetch(`${url}/shipping-quotes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ product_id: 1, quantity: 1 }],
        shipping_address: {
          name: 'John', address_line1: 'Street', city: 'City',
          postal_code: '12345', country: 'FR'
        }
      })
    });
    assert.equal(res.status, 401);
  });
});

test('POST /store/shipping-quotes checks stock', async () => {
  await withStore(async (url) => {
    const res = await fetch(`${url}/shipping-quotes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ product_id: 1, quantity: 100 }],
        shipping_address: {
          name: 'John', address_line1: 'Street', city: 'City',
          postal_code: '12345', country: 'FR'
        }
      })
    }, {
      products: [productRow({ stock_quantity: 10 })]
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.equal(data.code, 'stock_unavailable');
  }, { products: [productRow({ stock_quantity: 10 })] });
});

test('POST /store/shipping-quotes returns shipping options', async () => {
  await withStore(async (url) => {
    const res = await fetch(`${url}/shipping-quotes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ product_id: 1, quantity: 2 }],
        shipping_address: {
          name: 'John Doe', address_line1: '123 Main St', city: 'Paris',
          postal_code: '75001', country: 'FR'
        }
      })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert(data.shipping_quote_id);
    assert(data.expires_at);
    assert.equal(data.currency, 'EUR');
    assert.equal(data.subtotal_minor, 6400); // 3200 * 2
    assert(Array.isArray(data.shipping_options));
    assert(data.shipping_options.length > 0);
    assert(data.shipping_options[0].id);
    assert(data.shipping_options[0].label);
    assert(Number.isInteger(data.shipping_options[0].shipping_minor));
  }, { products: [productRow()] });
});

test('POST /store/shipping-quotes/:id/select validates expiration', async () => {
  const pastDate = new Date(Date.now() - 60000).toISOString();

  await withStore(async (url) => {
    const res = await fetch(`${url}/shipping-quotes/sq_test/select`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipping_option_id: 'so_test' })
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.equal(data.code, 'quote_expired');
  }, {
    shipping: {
      quotes: [{
        id: 'sq_test',
        customer_id: userId,
        expires_at: pastDate,
        currency: 'EUR',
        subtotal_minor: 6400,
        country_code: 'FR'
      }]
    }
  });
});

test('POST /store/shipping-quotes/:id/select requires ownership', async () => {
  const futureDate = new Date(Date.now() + 600000).toISOString();

  await withStore(async (url) => {
    const res = await fetch(`${url}/shipping-quotes/sq_test/select`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipping_option_id: 'so_test' })
    });
    assert.equal(res.status, 403);
  }, {
    shipping: {
      quotes: [{
        id: 'sq_test',
        customer_id: 999, // Different user
        expires_at: futureDate,
        currency: 'EUR',
        subtotal_minor: 6400,
        country_code: 'FR'
      }]
    }
  });
});

test('POST /store/shipping-quotes/:id/select returns checkout quote', async () => {
  const futureDate = new Date(Date.now() + 600000).toISOString();

  await withStore(async (url) => {
    const res = await fetch(`${url}/shipping-quotes/sq_test/select`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ shipping_option_id: 'so_test' })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert(data.checkout_quote_id);
    assert(data.expires_at);
    assert.equal(data.currency, 'EUR');
    assert.equal(data.subtotal_minor, 6400);
    assert.equal(data.shipping_minor, 500);
    assert.equal(data.tax_minor, 1380); // 20% of (6400 + 500)
    assert.equal(data.total_minor, 8280);
  }, {
    shipping: {
      quotes: [{
        id: 'sq_test',
        customer_id: userId,
        expires_at: futureDate,
        currency: 'EUR',
        subtotal_minor: 6400,
        country_code: 'FR',
        shipping_address_name: 'John Doe',
        shipping_address_line1: '123 Main St',
        shipping_address_line2: null,
        shipping_address_city: 'Paris',
        shipping_address_region: null,
        shipping_address_postal_code: '75001'
      }],
      options: [{
        id: 'so_test',
        shipping_quote_id: 'sq_test',
        shipping_minor: 500,
        carrier_code: 'standard'
      }],
      items: []
    }
  });
});
