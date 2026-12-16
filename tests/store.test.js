const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middleware/auth');
const store = require('../routes/store');

const token = jwt.sign({ user_id: 7 }, JWT_SECRET);

async function withStore(rows, run, options = {}) {
  const calls = [];
  let releases = 0;
  const conn = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM store_countries')) return options.countries || [{ currency: 'EUR' }];
      if (sql.includes('FROM products p')) return rows;
      if (sql.includes('FROM product_images')) return options.images || [];
      throw new Error('Unexpected query');
    },
    release() { releases++; }
  };
  const app = express();
  app.use(express.json());
  app.locals.db = { getConnection: async () => conn };
  app.use('/store', store);
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const url = `http://127.0.0.1:${server.address().port}/store`;
  try {
    await run(url, calls, () => releases);
  } finally {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
}

function row(overrides = {}) {
  return {
    id: 1, name: 'Produit', description: 'Description', language: 'fr',
    is_new: 0, featured_order: null, stock_quantity: 10,
    currency: 'EUR', amount_minor: 3200, ...overrides
  };
}

test('product response selects language and country and includes ordered images', async () => {
  await withStore([row()], async (url, calls, released) => {
    const response = await fetch(`${url}/products?lang=fr&country=de`, {
      headers: { 'Accept-Language': 'ja' }
    });
    const { products } = await response.json();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('vary'), /Accept-Language/i);
    assert.deepEqual(calls[0].params, ['DE']);
    assert.deepEqual(calls[1].params, ['fr', 'DE', 'EUR']);
    assert.match(calls[1].sql, /COALESCE\(cp\.amount_minor, preferred\.amount_minor, usd\.amount_minor\)/);
    assert.equal(products[0].price, 32);
    assert.equal(products[0].image_url, 'front');
    assert.deepEqual(products[0].images.map(image => image.image_url), ['front', 'back']);
    assert.equal(released(), 1);
  }, { images: [
    { product_id: 1, id: 4, image_url: 'front', sort_order: 0 },
    { product_id: 1, id: 7, image_url: 'back', sort_order: 1 }
  ] });
});

test('language and price fallbacks and zero-decimal currency are reflected', async () => {
  await withStore([row({ name: 'English', language: 'en', currency: 'JPY', amount_minor: 5000 })], async (url, calls) => {
    const response = await fetch(`${url}/products/1?country=JP`, {
      headers: { 'Accept-Language': 'zh-tw,ja;q=0.8' }
    });
    const { product } = await response.json();
    assert.deepEqual(calls[1].params, ['zh-TW', 'JP', 'JPY', '1']);
    assert.equal(product.language, 'en');
    assert.equal(product.price, 5000);
    assert.equal(product.amount_minor, 5000);
    assert.equal(product.image_url, null);
  }, { countries: [{ currency: 'JPY' }] });
});

test('unknown countries use USD and unavailable prices remain null', async () => {
  await withStore([row({ currency: null, amount_minor: null })], async (url, calls) => {
    const { products } = await (await fetch(`${url}/products?lang=xx&country=ZZ`)).json();
    assert.deepEqual(calls[1].params, ['en', 'ZZ', 'USD']);
    assert.equal(products[0].price, null);
    assert.equal(products[0].currency, null);
  }, { countries: [] });
});

test('quote computes product subtotal, but not a total or shipping', async () => {
  await withStore([row()], async url => {
    const response = await fetch(`${url}/quote`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ country: 'FR', items: [{ product_id: 1, quantity: 2 }] })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      country: 'FR', currency: 'EUR',
      items: [{ product_id: 1, quantity: 2, unit_amount_minor: 3200, amount_minor: 6400 }],
      subtotal_minor: 6400, shipping_minor: null, tax_minor: null, total_minor: null,
      checkout_available: false
    });
  });
});

test('quote rejects mixed currencies, invalid items, and insufficient stock', async () => {
  await withStore([row(), row({ id: 2, currency: 'USD', amount_minor: 3500 })], async url => {
    async function quote(items) {
      return fetch(`${url}/quote`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ country: 'FR', items })
      });
    }
    assert.equal((await quote([{ product_id: 1, quantity: 1 }, { product_id: 2, quantity: 1 }])).status, 400);
    assert.equal((await quote([{ product_id: 1, quantity: 11 }])).status, 400);
    assert.equal((await quote([{ product_id: 1, quantity: 1 }, { product_id: 1, quantity: 1 }])).status, 400);
  });
});

test('product list exposes stock, in_stock and available; stock < 1 or NULL is unavailable', async () => {
  await withStore([row({ stock_quantity: 3 }), row({ id: 2, stock_quantity: 0 }), row({ id: 3, stock_quantity: null })], async url => {
    const { products } = await (await fetch(`${url}/products?country=FR`)).json();
    assert.deepEqual(products.map(p => [p.stock, p.stock_quantity, p.in_stock, p.available]),
      [[3, 3, true, true], [0, 0, false, false], [0, 0, false, false]]);
  });
});

test('quote returns stock_unavailable code for out-of-stock and over-quantity items', async () => {
  await withStore([row({ stock_quantity: 2 }), row({ id: 2, stock_quantity: 0 })], async url => {
    for (const [items, available] of [[[{ product_id: 1, quantity: 3 }], 2], [[{ product_id: 2, quantity: 1 }], 0]]) {
      const response = await fetch(`${url}/quote`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ country: 'FR', items })
      });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.equal(body.code, 'stock_unavailable');
      assert.equal(body.available, available);
    }
  });
});

test('payment and orders remain disabled and invalid country is rejected', async () => {
  await withStore([], async url => {
    for (const endpoint of ['payment-intent', 'orders']) {
      const response = await fetch(`${url}/${endpoint}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(response.status, 503);
    }
    assert.equal((await fetch(`${url}/products?country=EUR`)).status, 400);
    assert.equal((await fetch(`${url}/products/123`)).status, 404);
  });
});
