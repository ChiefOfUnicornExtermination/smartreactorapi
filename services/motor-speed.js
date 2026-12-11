// The motor cannot turn the mechanism below ~80% power, so the user-facing
// 1-100 scale is mapped onto 81-100 on the device.
const DEVICE_MIN = 81;
const DEVICE_MAX = 100;
const SPAN = DEVICE_MAX - DEVICE_MIN;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function userSpeedToDeviceSpeed(userSpeed) {
  const s = clamp(Number(userSpeed), 1, 100);
  return DEVICE_MIN + Math.round(((s - 1) * SPAN) / 99);
}

function deviceSpeedToUserSpeed(deviceSpeed) {
  const d = clamp(Number(deviceSpeed), DEVICE_MIN, DEVICE_MAX);
  return clamp(1 + Math.round(((d - DEVICE_MIN) * 99) / SPAN), 1, 100);
}

module.exports = { userSpeedToDeviceSpeed, deviceSpeedToUserSpeed };
