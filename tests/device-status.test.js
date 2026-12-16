const test = require('node:test');
const assert = require('node:assert/strict');
const { recordActivity, getStatus } = require('../services/deviceStatus');

const W = 120000;
const T0 = 1_000_000;

test('never-seen device is unknown', () => {
  assert.deepEqual(getStatus({}, T0, W), { online: null, last_seen: null });
});

test('any device message within the window means online, then expires', () => {
  const s = {};
  recordActivity(s, ['device-a', 'light', 'status'], 'on', { now: T0 });
  assert.equal(getStatus(s, T0 + 1000, W).online, true);
  assert.equal(getStatus(s, T0 + 1000, W).last_seen, new Date(T0).toISOString());
  assert.equal(getStatus(s, T0 + W + 1, W).online, false);
});

test('explicit online stays online until a later offline', () => {
  const s = {};
  recordActivity(s, ['device-a', 'online'], 'online', { now: T0 });
  assert.equal(getStatus(s, T0 + 10 * W, W).online, true);
  recordActivity(s, ['device-a', 'online'], 'offline', { now: T0 + 5 });
  assert.equal(getStatus(s, T0 + 10, W).online, false);
  recordActivity(s, ['device-a', 'rgb', 'status'], 'red', { now: T0 + 20 });
  assert.equal(getStatus(s, T0 + 30, W).online, true);
});

test('API command echoes and retained messages are not proof of life', () => {
  const s = {};
  assert.equal(recordActivity(s, ['device-a', 'light', 'command'], 'on', { now: T0 }), false);
  assert.deepEqual(getStatus(s, T0, W), { online: null, last_seen: null });
  recordActivity(s, ['device-a', 'light', 'status'], 'on', { retained: true, now: T0 });
  assert.equal(getStatus(s, T0, W).online, null);
});
