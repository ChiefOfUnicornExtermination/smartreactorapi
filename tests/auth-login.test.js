const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const auth = require('../routes/auth');
const { JWT_SECRET } = require('../middleware/auth');
const { reserveLoginAttempt } = require('../middleware/login-rate-limit');

const user = {
  id: 123,
  email: 'user@example.com',
  username: 'testuser',
  password_hash: bcrypt.hashSync('correct-password', 10),
  password_login_enabled: 1,
  email_verified_at: new Date()
};

async function withAuth(run, options = {}) {
  const calls = [];
  let releases = 0;
  const app = express();
  app.use(express.json());
  app.locals.db = {
    async getConnection() {
      return {
        async query(sql, params) {
          calls.push({ sql, params });
          if (options.queryError) throw new Error('database unavailable');
          const field = sql.includes('WHERE username') ? 'username' : 'email';
          const candidate = options.user || user;
          return candidate[field] === params[0] ? [candidate] : [];
        },
        release() { releases++; }
      };
    }
  };
  app.use('/auth', auth);
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const url = `http://127.0.0.1:${server.address().port}/auth/login`;
  const login = body => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  try {
    await run(login, calls, () => releases);
  } finally {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
}

test('legacy email and username identifiers issue the existing bearer token', async () => {
  await withAuth(async (login, calls, released) => {
    for (const body of [
      { email: ' User@Example.com ', password: 'correct-password' },
      { identifier: ' TestUser ', password: 'correct-password' },
      { identifier: 'TESTUSER', email: ' testuser ', password: 'correct-password' },
      { email: 'testuser', password: 'correct-password' }
    ]) {
      const response = await login(body);
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.user_id, 123);
      assert.equal(result.email, user.email);
      const payload = jwt.verify(result.token, JWT_SECRET);
      assert.equal(payload.user_id, 123);
      assert.equal(payload.email, user.email);
      assert.equal(payload.exp - payload.iat, 7 * 24 * 60 * 60);
    }
    assert.match(calls[0].sql, /WHERE email = \?/);
    assert.match(calls[1].sql, /WHERE username = \?/);
    assert.equal(released(), 4);
  });
});

test('rejects missing, invalid and conflicting inputs before querying', async () => {
  await withAuth(async (login, calls) => {
    for (const body of [
      {}, { identifier: 'testuser' }, { identifier: '', password: 'x' },
      { identifier: 'testuser', email: 'other', password: 'x' },
      { identifier: 'testuser', email: null, password: 'x' },
      { identifier: 'testuser', password: 123 },
      { identifier: {}, password: 'x' }
    ]) {
      assert.equal((await login(body)).status, 400);
    }
    assert.equal(calls.length, 0);
  });
});

test('unknown identifiers and incorrect passwords have identical errors', async () => {
  await withAuth(async login => {
    const missing = await login({ identifier: 'unknown-credentials', password: 'wrong' });
    const wrong = await login({ identifier: 'testuser', password: 'wrong' });
    assert.equal(missing.status, 401);
    assert.equal(wrong.status, 401);
    assert.deepEqual(await missing.json(), await wrong.json());
  });
});

test('preserves verification and password-login restrictions', async () => {
  for (const overrides of [
    { email_verified_at: null },
    { password_login_enabled: 0 }
  ]) {
    await withAuth(async login => {
      assert.equal((await login({ identifier: 'testuser', password: 'correct-password' })).status, 403);
    }, { user: { ...user, ...overrides } });
  }
});

test('limits failed attempts per normalized identifier and allows successful attempts', async () => {
  await withAuth(async (login, calls) => {
    for (let i = 0; i < 12; i++) {
      assert.equal((await login({ identifier: 'testuser', password: 'correct-password' })).status, 200);
    }
    for (let i = 0; i < 10; i++) {
      assert.equal((await login({ identifier: 'THROTTLE-USER', password: 'wrong' })).status, 401);
    }
    const response = await login({ identifier: ' throttle-user ', password: 'wrong' });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '900');
    assert.equal(calls.length, 22);
  });
});

test('database errors release the connection and do not consume attempts', async () => {
  await withAuth(async (login, calls, released) => {
    for (let i = 0; i < 11; i++) {
      assert.equal((await login({ identifier: 'db-error-user', password: 'x' })).status, 500);
    }
    assert.equal(calls.length, 11);
    assert.equal(released(), 11);
  }, { queryError: true });
});

test('source limit also prevents attempts across different identifiers', () => {
  for (let i = 0; i < 100; i++) {
    assert.ok(reserveLoginAttempt(`source-test-${i}`, 'source-limit-test'));
  }
  assert.equal(reserveLoginAttempt('source-test-next', 'source-limit-test'), null);
  assert.ok(reserveLoginAttempt('source-test-next', 'another-source'));
});

test('pending attempts count toward the limit and old reservations cannot reset a new window', () => {
  const originalNow = Date.now;
  let now = 1000000;
  Date.now = () => now;
  try {
    const reservations = Array.from({ length: 10 }, () => reserveLoginAttempt('pending-test', 'pending-source'));
    assert.ok(reservations.every(Boolean));
    assert.equal(reserveLoginAttempt('pending-test', 'pending-source'), null);
    reservations[0]();
    reservations[0]();
    assert.ok(reserveLoginAttempt('pending-test', 'pending-source'));
    assert.equal(reserveLoginAttempt('pending-test', 'pending-source'), null);
    now += 15 * 60 * 1000;
    for (let i = 0; i < 10; i++) {
      assert.ok(reserveLoginAttempt('pending-test', 'pending-source'));
    }
    reservations[1]();
    assert.equal(reserveLoginAttempt('pending-test', 'pending-source'), null);
  } finally {
    Date.now = originalNow;
  }
});
