process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled promise rejection:', reason);
});

require('dotenv').config();
const express = require('express');
const mqtt    = require('mqtt');
const cors    = require('cors');
const mariadb = require('mariadb');

// Validate required env vars early
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  console.error('ERROR: JWT_SECRET environment variable not set in production!');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1);
// Stripe webhook needs the raw body, so it must be registered before express.json().
app.use('/store/stripe-webhook', require('./routes/stripe-webhook'));
app.use(express.json());
app.use(cors());

// ─────────────────────────────────────────────────────────────────────────────
// Database
// ─────────────────────────────────────────────────────────────────────────────

const dbPool = mariadb.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'smartdevice',
  password: process.env.DB_PASSWORD || 'password',
  database: 'smartdevice',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  idleTimeout: 60000
});

async function testDatabase() {
  try {
    const conn = await dbPool.getConnection();
    await conn.query('SELECT 1');
    conn.release();
    console.log('✓ Database connected successfully');
  } catch (err) {
    console.error('✗ DATABASE CONNECTION FAILED:', err.message);
  }
}
setTimeout(() => testDatabase(), 1000);

async function ensureProvisionTable() {
  try {
    const conn = await dbPool.getConnection();
    await conn.query(`
      CREATE TABLE IF NOT EXISTS provision_sessions (
        id VARCHAR(36) PRIMARY KEY,
        user_id BIGINT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        claimed_device_id VARCHAR(64) DEFAULT NULL,
        status ENUM('active','claimed','expired') DEFAULT 'active',
        INDEX (status),
        INDEX (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);
    conn.release();
    console.log('✓ provision_sessions table ready');
  } catch (err) {
    console.error('Failed to ensure provision_sessions table:', err.message);
  }
}
setTimeout(() => ensureProvisionTable(), 1500);

async function ensureTauchoSsoSchema() {
  let conn;
  try {
    conn = await dbPool.getConnection();
    const columns = await conn.query('SHOW COLUMNS FROM users');
    const columnNames = new Set(columns.map(column => column.Field));
    if (!columnNames.has('taucho_user_id')) {
      await conn.query('ALTER TABLE users ADD COLUMN taucho_user_id VARCHAR(128) NULL');
    }
    if (!columnNames.has('taucho_linked_at')) {
      await conn.query('ALTER TABLE users ADD COLUMN taucho_linked_at DATETIME NULL');
    }
    if (!columnNames.has('password_login_enabled')) {
      await conn.query('ALTER TABLE users ADD COLUMN password_login_enabled TINYINT(1) NOT NULL DEFAULT 1');
    }

    const indexes = await conn.query('SHOW INDEX FROM users WHERE Key_name = ?', ['uq_users_taucho_user_id']);
    if (!indexes.length) {
      await conn.query('CREATE UNIQUE INDEX uq_users_taucho_user_id ON users (taucho_user_id)');
    }

    await conn.query(`
      CREATE TABLE IF NOT EXISTS taucho_sso_assertions (
        jti VARCHAR(128) PRIMARY KEY,
        expires_at DATETIME NOT NULL,
        consumed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_taucho_sso_assertions_expires_at (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);
    await conn.query('DELETE FROM taucho_sso_assertions WHERE expires_at < UTC_TIMESTAMP()');
    console.log('✓ Taucho SSO schema ready');
  } catch (err) {
    console.error('Failed to ensure Taucho SSO schema:', err.message);
  } finally {
    if (conn) conn.release();
  }
}
setTimeout(() => ensureTauchoSsoSchema(), 2000);

async function ensureUsernameSchema() {
  let conn;
  try {
    conn = await dbPool.getConnection();
    const columns = await conn.query('SHOW COLUMNS FROM users LIKE ?', ['username']);
    if (!columns.length) {
      await conn.query('ALTER TABLE users ADD COLUMN username VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL');
    }
    const indexes = await conn.query('SHOW INDEX FROM users WHERE Key_name = ?', ['uq_users_username']);
    if (!indexes.length) {
      await conn.query('CREATE UNIQUE INDEX uq_users_username ON users (username)');
    }
    console.log('✓ Username schema ready');
  } catch (err) {
    console.error('Failed to ensure username schema:', err.message);
  } finally {
    if (conn) conn.release();
  }
}
setTimeout(() => ensureUsernameSchema(), 2000);

async function ensureEmailVerificationSchema() {
  let conn;
  try {
    conn = await dbPool.getConnection();
    const columns = await conn.query('SHOW COLUMNS FROM users');
    const columnNames = new Set(columns.map(column => column.Field));
    if (!columnNames.has('email_verified_at')) {
      await conn.query('ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL');
      // Accounts created before email verification existed remain usable.
      await conn.query('UPDATE users SET email_verified_at = UTC_TIMESTAMP() WHERE email_verified_at IS NULL');
    }

    await conn.query(`
      CREATE TABLE IF NOT EXISTS email_verification_tokens (
        token_hash CHAR(64) PRIMARY KEY,
        user_id BIGINT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        used_at DATETIME NULL,
        INDEX idx_email_verification_tokens_user_id (user_id),
        INDEX idx_email_verification_tokens_expires_at (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);
    await conn.query('DELETE FROM email_verification_tokens WHERE expires_at < UTC_TIMESTAMP()');
    console.log('✓ Email verification schema ready');
  } catch (err) {
    console.error('Failed to ensure email verification schema:', err.message);
  } finally {
    if (conn) conn.release();
  }
}
setTimeout(() => ensureEmailVerificationSchema(), 2500);

// ─────────────────────────────────────────────────────────────────────────────
// MQTT
// ─────────────────────────────────────────────────────────────────────────────

const MQTT_HOST = process.env.MQTT_HOST || '127.0.0.1';
const MQTT_PORT = process.env.MQTT_PORT || 1883;
const MQTT_CLIENT_ID = 'rest-bridge-' + Math.random().toString(16).substr(2, 8);

const deviceState = {};
const { recordActivity } = require('./services/deviceStatus');
const pendingStatusWaiters = new Map();

function waitForStatus(deviceId, type, expectedValue, timeoutMs = 5000) {
  const key = `${deviceId}:${type}`;
  return new Promise((resolve, reject) => {
    const entry = { expected: expectedValue, resolve, reject };
    if (!pendingStatusWaiters.has(key)) pendingStatusWaiters.set(key, []);
    pendingStatusWaiters.get(key).push(entry);
    entry.timeoutId = setTimeout(() => {
      const arr = pendingStatusWaiters.get(key) || [];
      const idx = arr.indexOf(entry);
      if (idx !== -1) arr.splice(idx, 1);
      if (arr.length === 0) pendingStatusWaiters.delete(key);
      reject(new Error('timeout waiting for device status'));
    }, timeoutMs);
  });
}

const mqttClient = mqtt.connect({
  protocol: 'mqtt',
  host: MQTT_HOST,
  port: MQTT_PORT,
  clientId: MQTT_CLIENT_ID,
  clean: true,
  connectTimeout: 4000,
  reconnectPeriod: 1000,
  family: 4,
});

mqttClient.on('connect', () => {
  console.log('✓ Connected to MQTT broker');
  mqttClient.subscribe('device-+/light/status');
  mqttClient.subscribe('device-+/motor/status');
  mqttClient.subscribe('device-+/rgb/status');
  mqttClient.subscribe('device-+/online');
  // Catch-all so any device message counts as a sign of life
  mqttClient.subscribe('device-+/#');
});

mqttClient.on('message', async (topic, message, packet) => {
  const payload = message.toString();
  const parts = topic.split('/');
  const deviceId = parts[0];
  if (!deviceState[deviceId]) deviceState[deviceId] = {};

  if (process.env.LOG_LEVEL === 'debug' || process.env.DEBUG_MQTT === '1') {
    console.debug(`[MQTT] ${deviceId} topic=${topic} retain=${!!(packet && packet.retain)} payload=${JSON.stringify(payload.slice(0, 200))}`);
  }

  if (!recordActivity(deviceState[deviceId], parts, payload, { retained: !!(packet && packet.retain) })) return;
  if (parts.length === 2 && parts[1] === 'online') return;
  if (parts.length !== 3 || parts[2] !== 'status') return;

  const type = parts[1];
  deviceState[deviceId][type] = payload;

  const key = `${deviceId}:${type}`;
  const waiters = pendingStatusWaiters.get(key) || [];
  for (const w of waiters.slice()) {
    if (w.expected === null || String(w.expected) === String(payload)) {
      clearTimeout(w.timeoutId);
      try { w.resolve(payload); } catch (_) {}
      const arr = pendingStatusWaiters.get(key) || [];
      const idx = arr.indexOf(w);
      if (idx !== -1) arr.splice(idx, 1);
    }
  }
  if (pendingStatusWaiters.has(key) && pendingStatusWaiters.get(key).length === 0) {
    pendingStatusWaiters.delete(key);
  }

  try {
    const conn = await dbPool.getConnection();
    await conn.query('INSERT INTO device_logs (device_id, action) VALUES (?, ?)', [deviceId, `${type}_${payload}`]);
    conn.release();
  } catch (err) {
    console.error('Failed to log device action:', err.message);
  }
});

mqttClient.on('error', (err) => console.error('MQTT error:', err.message));

// ─────────────────────────────────────────────────────────────────────────────
// Share DB pool, MQTT client, and device state with all routes via app.locals
// ─────────────────────────────────────────────────────────────────────────────

app.locals.db          = dbPool;
app.locals.mqttClient  = mqttClient;
app.locals.deviceState = deviceState;

// ─────────────────────────────────────────────────────────────────────────────
// Routes
// ─────────────────────────────────────────────────────────────────────────────

app.get('/', (req, res) => res.json({ message: 'Smart Device REST API' }));

app.use('/auth',      require('./routes/auth'));
app.use('/devices',   require('./routes/devices'));
app.use('/provision', require('./routes/provision'));
app.use('/firmware',  require('./routes/ota'));
app.use('/store/admin/stock', require('./routes/admin-stock'));
app.use('/store',     require('./routes/store.js'));
app.use('/catalog',   require('./routes/catalog'));
app.use('/contact',   require('./routes/contact'));

// ─────────────────────────────────────────────────────────────────────────────
// Health + debug
// ─────────────────────────────────────────────────────────────────────────────

app.get('/health', async (req, res) => {
  let dbStatus = 'ok', dbError = null;
  try { const conn = await dbPool.getConnection(); await conn.query('SELECT 1'); conn.release(); } catch (err) { dbStatus = 'error'; dbError = err.message; }
  res.json({ status: 'ok', mqtt: MQTT_HOST + ':' + MQTT_PORT, database: dbStatus, database_error: dbError });
});

app.get('/debug/db-test', async (req, res) => {
  const result = { config: { host: process.env.DB_HOST || 'localhost', user: process.env.DB_USER || 'smartdevice', database: 'smartdevice' }, connection: null, devices: null, error: null };
  try {
    const conn = await dbPool.getConnection();
    result.connection = 'success';
    result.devices = await conn.query('SELECT id, name, type FROM devices');
    conn.release();
  } catch (err) { result.error = err.message; }
  res.json(result);
});
// ─────────────────────────────────────────────────────────────────────────────
// 404 + Start
// ─────────────────────────────────────────────────────────────────────────────

app.use((req, res) => res.status(404).json({ error: 'endpoint not found' }));

const PORT = process.env.PORT || 8080;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n--- Smart Device API ---`);
  console.log(`🚀 Listening on port ${PORT}`);
  console.log(`📡 MQTT: ${MQTT_HOST}:${MQTT_PORT}`);
  console.log(`🗄️  DB:   ${process.env.DB_HOST || 'localhost'}`);
});

process.on('SIGINT', () => { mqttClient.end(); process.exit(0); });
