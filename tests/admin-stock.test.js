const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middleware/auth');
const adminStock = require('../routes/admin-stock');

const adminToken = jwt.sign({ user_id: 1 }, JWT_SECRET);
const userToken = jwt.sign({ user_id: 2 }, JWT_SECRET);

async function withAdmin(run, stock = { 1: 5 }) {
  process.env.ADMIN_USER_IDS = '1, 99';
  const calls = [];
  const conn = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.startsWith('UPDATE products SET stock_quantity = ?')) {
        if (!(params[1] in stock)) return { affectedRows: 0 };
        stock[params[1]] = params[0];
        return { affectedRows: 1 };
      }
      if (sql.includes('stock_quantity + ? >= 0')) {
        const [delta, id] = params;
        if (!(id in stock) || stock[id] + delta < 0) return { affectedRows: 0 };
        stock[id] += delta;
        return { affectedRows: 1 };
      }
      if (sql.startsWith('SELECT id FROM products')) return params[0] in stock ? [{ id: params[0] }] : [];
      if (sql.startsWith('SELECT id, stock_quantity')) return [{ id: params[0], stock_quantity: stock[params[0]] }];
      if (sql.includes('FROM products p')) return Object.entries(stock).map(([id, q]) => ({ id: Number(id), stock_quantity: q, name: 'P' }));
      throw new Error('Unexpected query');
    },
    release() {}
  };
  const app = express();
  app.use(express.json());
  app.locals.db = { getConnection: async () => conn };
  app.use('/store/admin/stock', adminStock);
  const server = await new Promise(resolve => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const url = `http://127.0.0.1:${server.address().port}/store/admin/stock`;
  try {
    await run(url, stock);
  } finally {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
}

const call = (url, token, method, body) => fetch(url, {
  method,
  headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined
});

test('admin stock endpoints reject anonymous and non-admin users', async () => {
  await withAdmin(async url => {
    assert.equal((await call(url, null, 'GET')).status, 401);
    assert.equal((await call(url, userToken, 'GET')).status, 403);
    assert.equal((await call(`${url}/1`, userToken, 'PUT', { stock_quantity: 5 })).status, 403);
  });
});

test('admin can list, set and adjust stock; negative results are refused', async () => {
  await withAdmin(async (url, stock) => {
    const list = await (await call(url, adminToken, 'GET')).json();
    assert.deepEqual(list.products, [{ id: 1, name: 'P', stock_quantity: 5, in_stock: true }]);

    const set = await call(`${url}/1`, adminToken, 'PUT', { stock_quantity: 1000 });
    assert.equal((await set.json()).product.stock_quantity, 1000);

    const adj = await call(`${url}/1`, adminToken, 'PUT', { delta: -1 });
    assert.equal((await adj.json()).product.stock_quantity, 999);

    stock[1] = 1;
    const neg = await call(`${url}/1`, adminToken, 'PUT', { delta: -2 });
    assert.equal(neg.status, 400);
    assert.equal((await neg.json()).code, 'negative_stock');
    assert.equal(stock[1], 1);

    assert.equal((await call(`${url}/1`, adminToken, 'PUT', { stock_quantity: -1 })).status, 400);
    assert.equal((await call(`${url}/1`, adminToken, 'PUT', { stock_quantity: 1, delta: 1 })).status, 400);
    assert.equal((await call(`${url}/42`, adminToken, 'PUT', { stock_quantity: 3 })).status, 404);
  });
});
