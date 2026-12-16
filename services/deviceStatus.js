// Device connectivity tracking derived only from MQTT messages the device
// itself publishes. Commands the API sends (".../command") never count.

function timeoutMs() {
  const s = Number(process.env.DEVICE_ONLINE_TIMEOUT_SECONDS);
  return (Number.isFinite(s) && s > 0 ? s : 120) * 1000;
}

function isApiCommandTopic(parts) {
  return parts[parts.length - 1] === 'command';
}

// Records activity for a device topic. Returns false if the message was
// ignored (an echo of an API-sent command).
function recordActivity(state, parts, payload, { retained = false, now = Date.now() } = {}) {
  if (isApiCommandTopic(parts)) return false;
  if (parts.length === 2 && parts[1] === 'online') {
    if (payload === 'online' || payload === 'offline') {
      state.online = payload === 'online';
      state.onlineAt = now;
    }
  }
  // Retained messages replay old broker state, not live device activity.
  if (!retained) {
    state.lastMessageAt = now;
    state.lastSeen = new Date(now).toISOString();
  }
  return true;
}

// online: true | false | null (unknown: nothing ever received since startup)
function getStatus(state = {}, now = Date.now(), windowMs = timeoutMs()) {
  const hasMessage = typeof state.lastMessageAt === 'number';
  if (state.online === undefined && !hasMessage) return { online: null, last_seen: null };

  const recent = hasMessage && now - state.lastMessageAt <= windowMs;
  let online;
  if (state.online === true) online = true;
  else if (state.online === false) online = recent && state.lastMessageAt > state.onlineAt;
  else online = recent;
  return { online, last_seen: state.lastSeen || null };
}

module.exports = { recordActivity, getStatus, timeoutMs };
