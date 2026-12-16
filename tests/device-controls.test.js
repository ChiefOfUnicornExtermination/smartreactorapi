const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middleware/auth');
const devices = require('../routes/devices');

const token = jwt.sign({ user_id: 7 }, JWT_SECRET);

async function withApp(fn) {
  const published = [];
  const app = express();
  app.use(express.json());
  app.locals.db = {
    getConnection: async () => ({
      query: async (_sql, [id]) => (id === 'dev1' ? [{ id: 'dev1', name: 'Wand', type: 'penlightwaver' }] : []),
      release() {}
    })
  };
  app.locals.mqttClient = {
    connected: true,
    publish: (topic, payload, cb) => { published.push([topic, payload]); cb(); }
  };
  app.locals.deviceState = {};
  app.use('/devices', devices);
  const listener = await new Promise(resolve => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const post = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${listener.address().port}/devices/dev1${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
  };
  try { await fn({ post, published, app }); } finally { listener.close(); }
}

test('POST /light and /motor accept state and reject invalid values', () => withApp(async ({ post, published }) => {
  assert.equal((await post('/light', { state: 'on' })).body.light, 'on');
  assert.equal((await post('/light', { state: 'off' })).body.light, 'off');
  assert.equal((await post('/motor', { state: 'run' })).body.motor, 'running');
  assert.equal((await post('/motor', { state: 'stop' })).body.motor, 'stopped');
  assert.deepEqual(published.map(p => p[1]), ['on', 'off', 'run', 'stop']);
  assert.equal(published[0][0], 'dev1/light/command');

  for (const [path, body] of [['/light', { state: 'run' }], ['/light', {}], ['/motor', { state: 'on' }], ['/motor']]) {
    assert.equal((await post(path, body)).status, 400);
  }
  assert.equal(published.length, 4);
}));

test('POST /wave: speed 0 stops, 1-100 starts with mapped speed, invalid is 400', () => withApp(async ({ post, published }) => {
  const stop = await post('/wave', { speed: 0 });
  assert.equal(stop.status, 200);
  assert.deepEqual(published.pop(), ['dev1/wave/command', 'stop']);

  const start = await post('/wave', { speed: 1, color: 'red', durationSeconds: 5 });
  assert.equal(start.body.speed, 1);
  assert.equal(published.pop()[1], 'color=red;brightness=200;motorSpeed=81;durationSeconds=5');

  await post('/wave', { speed: 100 });
  assert.match(published.pop()[1], /motorSpeed=100/);
  await post('/wave', { motorSpeed: 50 });
  assert.match(published.pop()[1], /motorSpeed=90/);

  for (const speed of [-1, 101, 1.5, '50', null]) {
    assert.equal((await post('/wave', { speed })).status, 400);
  }
  assert.equal(published.length, 0);
}));

test('deprecated aliases still work', () => withApp(async ({ post, published }) => {
  assert.equal((await post('/light/on')).body.light, 'on');
  assert.equal((await post('/light/off')).body.light, 'off');
  assert.equal((await post('/motor/run')).body.motor, 'running');
  assert.equal((await post('/motor/stop')).body.motor, 'stopped');
  assert.equal((await post('/wave/stop')).status, 200);
  assert.deepEqual(published.pop(), ['dev1/wave/command', 'stop']);
}));
