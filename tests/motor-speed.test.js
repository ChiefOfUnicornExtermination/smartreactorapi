const test = require('node:test');
const assert = require('node:assert/strict');
const { userSpeedToDeviceSpeed, deviceSpeedToUserSpeed } = require('../services/motor-speed');

test('maps user speed 1-100 onto device speed 81-100', () => {
  assert.equal(userSpeedToDeviceSpeed(1), 81);
  assert.equal(userSpeedToDeviceSpeed(50), 90);
  assert.equal(userSpeedToDeviceSpeed(100), 100);
  assert.equal(userSpeedToDeviceSpeed(0), 81);
  assert.equal(userSpeedToDeviceSpeed(500), 100);
});

test('inverse mapping returns the user scale and clamps', () => {
  assert.equal(deviceSpeedToUserSpeed(81), 1);
  assert.equal(deviceSpeedToUserSpeed(100), 100);
  assert.equal(deviceSpeedToUserSpeed(50), 1);
  assert.equal(deviceSpeedToUserSpeed(255), 100);
  for (let s = 1; s <= 100; s++) {
    const d = userSpeedToDeviceSpeed(s);
    assert.ok(d >= 81 && d <= 100);
    assert.equal(userSpeedToDeviceSpeed(deviceSpeedToUserSpeed(d)), d);
  }
});
