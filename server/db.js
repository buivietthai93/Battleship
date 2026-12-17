// Storage layer for user accounts.
//
// - When DATABASE_URL is set (recommended for Render / production):
//   Stores accounts permanently in PostgreSQL (works with Neon, Supabase,
//   Render PostgreSQL, or any standard Postgres server).
// - When DATABASE_URL is not set (local development):
//   Falls back to a local JSON file (data.json) for zero-setup testing.

const fs = require('fs');
const path = require('path');

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data.json');
const usePostgres = Boolean(DATABASE_URL);

let pool = null;

function createPostgresPool() {
  const { Pool } = require('pg');

  const sslDisabled =
    process.env.PGSSLMODE === 'disable' ||
    /[?&]sslmode=disable\b/i.test(DATABASE_URL) ||
    (/(?:localhost|127\.0\.0\.1)/i.test(DATABASE_URL) && !/[?&]sslmode=require\b/i.test(DATABASE_URL));

  const pgPool = new Pool({
    connectionString: DATABASE_URL,
    ssl: sslDisabled ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });

  // Cloud Postgres providers (e.g. Neon) close idle connections automatically.
  // Handle pool errors so the Node process does not crash on idle disconnects.
  pgPool.on('error', (err) => {
    console.error('[DB] Lỗi kết nối nền PostgreSQL:', err.message);
  });

  return pgPool;
}

// ---- JSON fallback helpers ----

function loadJson() {
  if (!fs.existsSync(DB_PATH)) {
    return { nextId: 1, users: [] };
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.users)) {
      return { nextId: 1, users: [] };
    }
    return parsed;
  } catch (e) {
    console.error('[DB] Không đọc được data.json, khởi tạo lại từ đầu.', e);
    return { nextId: 1, users: [] };
  }
}

function saveJson(data) {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

// ---- Public async API ----

function getStorageMode() {
  return usePostgres ? 'postgres' : 'json';
}

async function init() {
  if (usePostgres) {
    pool = createPostgresPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(32) NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    console.log('[DB] Đã kết nối PostgreSQL thành công (lưu trữ vĩnh viễn).');
  } else {
    console.warn(
      '[DB] Chưa cấu hình DATABASE_URL — đang dùng file cục bộ data.json. ' +
        'Trên Render gói miễn phí, file này sẽ bị xóa khi server khởi động lại!'
    );
  }
}

async function healthCheck() {
  if (usePostgres) {
    await pool.query('SELECT 1');
  }
  return true;
}

async function getUserByUsername(username) {
  if (usePostgres) {
    const { rows } = await pool.query(
      'SELECT id, username, password_hash, wins, losses, created_at FROM users WHERE username = $1',
      [username]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  return data.users.find((u) => u.username === username) || null;
}

async function getUserById(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;

  if (usePostgres) {
    const { rows } = await pool.query(
      'SELECT id, username, password_hash, wins, losses, created_at FROM users WHERE id = $1',
      [numericId]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  return data.users.find((u) => u.id === numericId) || null;
}

async function createUser(username, passwordHash) {
  if (usePostgres) {
    try {
      const { rows } = await pool.query(
        `INSERT INTO users (username, password_hash)
         VALUES ($1, $2)
         RETURNING id, username, password_hash, wins, losses, created_at`,
        [username, passwordHash]
      );
      return rows[0];
    } catch (err) {
      if (err && err.code === '23505') {
        const dupErr = new Error('Username already exists');
        dupErr.code = 'USER_EXISTS';
        throw dupErr;
      }
      throw err;
    }
  }

  const data = loadJson();
  if (data.users.some((u) => u.username === username)) {
    const dupErr = new Error('Username already exists');
    dupErr.code = 'USER_EXISTS';
    throw dupErr;
  }
  const user = {
    id: data.nextId++,
    username,
    password_hash: passwordHash,
    wins: 0,
    losses: 0,
    created_at: new Date().toISOString(),
  };
  data.users.push(user);
  saveJson(data);
  return user;
}

async function incrementWins(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;

  if (usePostgres) {
    await pool.query('UPDATE users SET wins = wins + 1 WHERE id = $1', [numericId]);
    return;
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.wins += 1;
    saveJson(data);
  }
}

async function incrementLosses(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;

  if (usePostgres) {
    await pool.query('UPDATE users SET losses = losses + 1 WHERE id = $1', [numericId]);
    return;
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.losses += 1;
    saveJson(data);
  }
}

async function close() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  init,
  close,
  healthCheck,
  getStorageMode,
  getUserByUsername,
  getUserById,
  createUser,
  incrementWins,
  incrementLosses,
};
