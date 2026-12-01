const crypto = require('crypto');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_IDENTIFIER_ATTEMPTS = 10;
const MAX_SOURCE_ATTEMPTS = 100;
const MAX_KEYS = 10000;
const attempts = new Map();

function reserveLoginAttempt(identifier, source) {
  const now = Date.now();
  const keys = [
    { key: crypto.createHash('sha256').update(`identifier:${identifier}`).digest('hex'), limit: MAX_IDENTIFIER_ATTEMPTS },
    { key: crypto.createHash('sha256').update(`source:${source}`).digest('hex'), limit: MAX_SOURCE_ATTEMPTS }
  ];
  if (attempts.size + keys.length > MAX_KEYS) {
    for (const [key, entry] of attempts) {
      if (entry.expiresAt <= now) attempts.delete(key);
    }
  }
  for (const item of keys) {
    item.entry = attempts.get(item.key);
    if (item.entry && item.entry.expiresAt <= now) {
      attempts.delete(item.key);
      item.entry = undefined;
    }
    if (item.entry && item.entry.count >= item.limit) return null;
  }
  if (attempts.size + keys.filter(item => !item.entry).length > MAX_KEYS) return null;
  for (const item of keys) {
    if (!item.entry) {
      item.entry = { count: 0, expiresAt: now + WINDOW_MS };
      attempts.set(item.key, item.entry);
    }
    item.entry.count++;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const { key, entry } of keys) {
      if (attempts.get(key) === entry && --entry.count === 0) attempts.delete(key);
    }
  };
}

module.exports = { reserveLoginAttempt };
