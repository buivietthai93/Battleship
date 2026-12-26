// Storage layer for user accounts and friendships.
//
// - When DATABASE_URL is set (recommended for Render / production):
//   Stores accounts & friendships permanently in PostgreSQL (Neon, Supabase,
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

function emptyJsonState() {
  return {
    nextId: 1,
    users: [],
    nextFriendshipId: 1,
    friendships: [],
    sudokuSessions: [],
    nextSudokuCompletionId: 1,
    sudokuCompletions: [],
  };
}

function loadJson() {
  if (!fs.existsSync(DB_PATH)) {
    return emptyJsonState();
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.users)) {
      return emptyJsonState();
    }
    if (!Array.isArray(parsed.friendships)) {
      parsed.friendships = [];
    }
    if (!Number.isInteger(parsed.nextFriendshipId)) {
      const maxFid = parsed.friendships.reduce((m, f) => Math.max(m, f.id || 0), 0);
      parsed.nextFriendshipId = maxFid + 1;
    }
    if (!Array.isArray(parsed.sudokuSessions)) {
      parsed.sudokuSessions = [];
    }
    if (!Array.isArray(parsed.sudokuCompletions)) {
      parsed.sudokuCompletions = [];
    }
    if (!Number.isInteger(parsed.nextSudokuCompletionId)) {
      const maxCid = parsed.sudokuCompletions.reduce((m, c) => Math.max(m, c.id || 0), 0);
      parsed.nextSudokuCompletionId = maxCid + 1;
    }
    return parsed;
  } catch (e) {
    console.error('[DB] Không đọc được data.json, khởi tạo lại từ đầu.', e);
    return emptyJsonState();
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
        password_hash TEXT NOT NULL DEFAULT '',
        avatar TEXT,
        google_id VARCHAR(128),
        email VARCHAR(255),
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        best_2048 INTEGER NOT NULL DEFAULT 0,
        best_2048_tile INTEGER NOT NULL DEFAULT 0,
        caro_wins INTEGER NOT NULL DEFAULT 0,
        caro_losses INTEGER NOT NULL DEFAULT 0,
        chess_wins INTEGER NOT NULL DEFAULT 0,
        chess_losses INTEGER NOT NULL DEFAULT 0,
        chess_draws INTEGER NOT NULL DEFAULT 0,
        xiangqi_wins INTEGER NOT NULL DEFAULT 0,
        xiangqi_losses INTEGER NOT NULL DEFAULT 0,
        xiangqi_draws INTEGER NOT NULL DEFAULT 0,
        ludo_wins INTEGER NOT NULL DEFAULT 0,
        ludo_losses INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(128)`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255)`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS best_2048 INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS best_2048_tile INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS caro_wins INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS caro_losses INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS chess_wins INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS chess_losses INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS chess_draws INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS xiangqi_wins INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS xiangqi_losses INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS xiangqi_draws INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ludo_wins INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ludo_losses INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id
      ON users(google_id) WHERE google_id IS NOT NULL
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS friendships (
        id SERIAL PRIMARY KEY,
        requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status VARCHAR(16) NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (requester_id, addressee_id),
        CHECK (requester_id <> addressee_id)
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_friendships_requester ON friendships(requester_id)
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships(addressee_id)
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS sudoku_sessions (
        id VARCHAR(64) PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        puzzle_id VARCHAR(64) NOT NULL,
        level SMALLINT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        used_hint BOOLEAN NOT NULL DEFAULT FALSE,
        hint_eliminations JSONB NOT NULL DEFAULT '{}'::jsonb,
        mistakes INTEGER NOT NULL DEFAULT 0,
        failed_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        elapsed_ms INTEGER
      )
    `);
    await pool.query(`ALTER TABLE sudoku_sessions ADD COLUMN IF NOT EXISTS mistakes INTEGER NOT NULL DEFAULT 0`);
    await pool.query(`ALTER TABLE sudoku_sessions ADD COLUMN IF NOT EXISTS failed_at TIMESTAMPTZ`);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_sudoku_sessions_user_level
      ON sudoku_sessions(user_id, level)
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS sudoku_completions (
        id SERIAL PRIMARY KEY,
        session_id VARCHAR(64) NOT NULL UNIQUE REFERENCES sudoku_sessions(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        puzzle_id VARCHAR(64) NOT NULL,
        level SMALLINT NOT NULL,
        elapsed_ms INTEGER NOT NULL,
        used_hint BOOLEAN NOT NULL DEFAULT FALSE,
        completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_sudoku_completions_lb
      ON sudoku_completions(level, used_hint, elapsed_ms ASC, completed_at ASC)
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_sudoku_completions_user
      ON sudoku_completions(user_id, level)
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

// ---- Users ----

const USER_SELECT_COLS =
  'id, username, password_hash, avatar, google_id, email, wins, losses, best_2048, best_2048_tile, caro_wins, caro_losses, chess_wins, chess_losses, chess_draws, xiangqi_wins, xiangqi_losses, xiangqi_draws, ludo_wins, ludo_losses, created_at';

function normalizeUserRecord(u) {
  if (!u) return null;
  return {
    ...u,
    avatar: u.avatar || null,
    google_id: u.google_id || null,
    email: u.email || null,
    best_2048: Number(u.best_2048) || 0,
    best_2048_tile: Number(u.best_2048_tile) || 0,
    caro_wins: Number(u.caro_wins) || 0,
    caro_losses: Number(u.caro_losses) || 0,
    chess_wins: Number(u.chess_wins) || 0,
    chess_losses: Number(u.chess_losses) || 0,
    chess_draws: Number(u.chess_draws) || 0,
    xiangqi_wins: Number(u.xiangqi_wins) || 0,
    xiangqi_losses: Number(u.xiangqi_losses) || 0,
    xiangqi_draws: Number(u.xiangqi_draws) || 0,
    ludo_wins: Number(u.ludo_wins) || 0,
    ludo_losses: Number(u.ludo_losses) || 0,
  };
}

const MAX_USERNAME_LENGTH = 32;

function makeBaseUsername(displayName, email) {
  let raw = (displayName || '').trim();
  if (!raw && email) {
    raw = String(email).split('@')[0] || '';
  }
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  let base = ascii.slice(0, MAX_USERNAME_LENGTH).replace(/_+$/, '');
  if (base.length < 3) {
    base = 'gg_player';
  }
  return base;
}

async function getUserByUsername(username) {
  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT ${USER_SELECT_COLS} FROM users WHERE username = $1`,
      [username]
    );
    return normalizeUserRecord(rows[0] || null);
  }

  const data = loadJson();
  const user = data.users.find((u) => u.username === username);
  return normalizeUserRecord(user || null);
}

async function getUserById(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT ${USER_SELECT_COLS} FROM users WHERE id = $1`,
      [numericId]
    );
    return normalizeUserRecord(rows[0] || null);
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  return normalizeUserRecord(user || null);
}

async function getUserByGoogleId(googleId) {
  const gid = String(googleId || '').trim();
  if (!gid) return null;

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT ${USER_SELECT_COLS} FROM users WHERE google_id = $1`,
      [gid]
    );
    return normalizeUserRecord(rows[0] || null);
  }

  const data = loadJson();
  const user = data.users.find((u) => u.google_id === gid);
  return normalizeUserRecord(user || null);
}

async function createUser(username, passwordHash) {
  if (usePostgres) {
    try {
      const { rows } = await pool.query(
        `INSERT INTO users (username, password_hash)
         VALUES ($1, $2)
         RETURNING ${USER_SELECT_COLS}`,
        [username, passwordHash]
      );
      return normalizeUserRecord(rows[0]);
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
    avatar: null,
    google_id: null,
    email: null,
    wins: 0,
    losses: 0,
    best_2048: 0,
    best_2048_tile: 0,
    caro_wins: 0,
    caro_losses: 0,
    chess_wins: 0,
    chess_losses: 0,
    chess_draws: 0,
    xiangqi_wins: 0,
    xiangqi_losses: 0,
    xiangqi_draws: 0,
    ludo_wins: 0,
    ludo_losses: 0,
    created_at: new Date().toISOString(),
  };
  data.users.push(user);
  saveJson(data);
  return normalizeUserRecord(user);
}

async function findOrCreateOAuthUser({
  provider,
  providerId,
  displayName,
  email,
  avatar,
}) {
  const pid = String(providerId || '').trim();
  if (!pid || provider !== 'google') {
    throw new Error('Invalid OAuth provider');
  }
  const normalizedEmail = email ? String(email).trim().toLowerCase() : null;
  const existing = await getUserByGoogleId(pid);

  if (existing) {
    const nextAvatar = existing.avatar || avatar || null;
    const nextEmail = existing.email || normalizedEmail || null;

    if (usePostgres) {
      const { rows } = await pool.query(
        `UPDATE users
         SET avatar = $2,
             email = $3
         WHERE id = $1
         RETURNING ${USER_SELECT_COLS}`,
        [existing.id, nextAvatar, nextEmail]
      );
      return { user: normalizeUserRecord(rows[0]), isNew: false };
    }

    const data = loadJson();
    const u = data.users.find((item) => item.id === existing.id);
    if (u) {
      u.avatar = nextAvatar;
      u.email = nextEmail;
      saveJson(data);
      return { user: normalizeUserRecord(u), isNew: false };
    }
    return { user: existing, isNew: false };
  }

  const base = makeBaseUsername(displayName, normalizedEmail);

  if (usePostgres) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const suffix = attempt === 0 ? '' : String(Math.floor(100 + Math.random() * 9000));
      const trimmedBase = base.slice(0, MAX_USERNAME_LENGTH - suffix.length).replace(/_+$/, '');
      const candidate = (trimmedBase + suffix).slice(0, MAX_USERNAME_LENGTH);
      try {
        const { rows } = await pool.query(
          `INSERT INTO users (username, password_hash, avatar, google_id, email)
           VALUES ($1, '', $2, $3, $4)
           RETURNING ${USER_SELECT_COLS}`,
          [candidate, avatar || null, pid, normalizedEmail]
        );
        return { user: normalizeUserRecord(rows[0]), isNew: true };
      } catch (err) {
        if (err && err.code === '23505') {
          // If providerId raced, return that user; otherwise retry with a new username suffix
          const raced = await getUserByGoogleId(pid);
          if (raced) return { user: raced, isNew: false };
          continue;
        }
        throw err;
      }
    }
    throw new Error('Could not generate unique username for OAuth account');
  }

  const data = loadJson();
  let candidate = base;
  let attempt = 0;
  while (data.users.some((u) => u.username === candidate)) {
    attempt++;
    const suffix = String(Math.floor(100 + Math.random() * 9000));
    const trimmedBase = base.slice(0, MAX_USERNAME_LENGTH - suffix.length).replace(/_+$/, '');
    candidate = (trimmedBase + suffix).slice(0, MAX_USERNAME_LENGTH);
    if (attempt > 30) throw new Error('Could not generate unique username');
  }

  const user = {
    id: data.nextId++,
    username: candidate,
    password_hash: '',
    avatar: avatar || null,
    google_id: pid,
    email: normalizedEmail,
    wins: 0,
    losses: 0,
    best_2048: 0,
    best_2048_tile: 0,
    caro_wins: 0,
    caro_losses: 0,
    chess_wins: 0,
    chess_losses: 0,
    chess_draws: 0,
    xiangqi_wins: 0,
    xiangqi_losses: 0,
    xiangqi_draws: 0,
    ludo_wins: 0,
    ludo_losses: 0,
    created_at: new Date().toISOString(),
  };
  data.users.push(user);
  saveJson(data);
  return { user: normalizeUserRecord(user), isNew: true };
}

async function linkOAuthToUser({
  userId,
  provider,
  providerId,
  email,
  avatar,
}) {
  const uid = Number(userId);
  const pid = String(providerId || '').trim();
  if (!Number.isInteger(uid) || uid <= 0 || !pid || provider !== 'google') return null;

  const owner = await getUserByGoogleId(pid);
  if (owner && owner.id !== uid) {
    const err = new Error('OAuth account already linked to another user');
    err.code = 'OAUTH_ALREADY_LINKED';
    throw err;
  }

  const current = await getUserById(uid);
  if (!current) return null;

  const nextAvatar = current.avatar || avatar || null;
  const nextEmail = current.email || (email ? String(email).trim().toLowerCase() : null);

  if (usePostgres) {
    const { rows } = await pool.query(
      `UPDATE users
       SET avatar = $2,
           email = $3,
           google_id = $4
       WHERE id = $1
       RETURNING ${USER_SELECT_COLS}`,
      [uid, nextAvatar, nextEmail, pid]
    );
    return normalizeUserRecord(rows[0] || null);
  }

  const data = loadJson();
  const u = data.users.find((item) => item.id === uid);
  if (!u) return null;
  u.avatar = nextAvatar;
  u.email = nextEmail;
  u.google_id = pid;
  saveJson(data);
  return normalizeUserRecord(u);
}

async function updateUserAvatar(id, avatar) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  const normalized = avatar || null;

  if (usePostgres) {
    const { rows } = await pool.query(
      `UPDATE users
       SET avatar = $2
       WHERE id = $1
       RETURNING id, username, avatar, wins, losses, created_at`,
      [numericId, normalized]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (!user) return null;
  user.avatar = normalized;
  saveJson(data);
  return { ...user };
}

async function updateUsername(id, newUsername) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  const username = String(newUsername || '').trim();
  if (!username) return null;

  if (usePostgres) {
    try {
      const { rows } = await pool.query(
        `UPDATE users
         SET username = $2
         WHERE id = $1
         RETURNING ${USER_SELECT_COLS}`,
        [numericId, username]
      );
      return normalizeUserRecord(rows[0] || null);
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
  const user = data.users.find((u) => u.id === numericId);
  if (!user) return null;
  if (data.users.some((u) => u.id !== numericId && u.username === username)) {
    const dupErr = new Error('Username already exists');
    dupErr.code = 'USER_EXISTS';
    throw dupErr;
  }
  user.username = username;
  saveJson(data);
  return normalizeUserRecord(user);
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

async function incrementCaroWins(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;

  if (usePostgres) {
    await pool.query('UPDATE users SET caro_wins = COALESCE(caro_wins, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.caro_wins = (Number(user.caro_wins) || 0) + 1;
    saveJson(data);
  }
}

async function incrementCaroLosses(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;

  if (usePostgres) {
    await pool.query('UPDATE users SET caro_losses = COALESCE(caro_losses, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.caro_losses = (Number(user.caro_losses) || 0) + 1;
    saveJson(data);
  }
}

async function incrementChessWins(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET chess_wins = COALESCE(chess_wins, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.chess_wins = (Number(user.chess_wins) || 0) + 1;
    saveJson(data);
  }
}

async function incrementChessLosses(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET chess_losses = COALESCE(chess_losses, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.chess_losses = (Number(user.chess_losses) || 0) + 1;
    saveJson(data);
  }
}

async function incrementChessDraws(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET chess_draws = COALESCE(chess_draws, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.chess_draws = (Number(user.chess_draws) || 0) + 1;
    saveJson(data);
  }
}

async function incrementXiangqiWins(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET xiangqi_wins = COALESCE(xiangqi_wins, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.xiangqi_wins = (Number(user.xiangqi_wins) || 0) + 1;
    saveJson(data);
  }
}

async function incrementXiangqiLosses(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET xiangqi_losses = COALESCE(xiangqi_losses, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.xiangqi_losses = (Number(user.xiangqi_losses) || 0) + 1;
    saveJson(data);
  }
}

async function incrementXiangqiDraws(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET xiangqi_draws = COALESCE(xiangqi_draws, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.xiangqi_draws = (Number(user.xiangqi_draws) || 0) + 1;
    saveJson(data);
  }
}

async function incrementLudoWins(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET ludo_wins = COALESCE(ludo_wins, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.ludo_wins = (Number(user.ludo_wins) || 0) + 1;
    saveJson(data);
  }
}

async function incrementLudoLosses(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  if (usePostgres) {
    await pool.query('UPDATE users SET ludo_losses = COALESCE(ludo_losses, 0) + 1 WHERE id = $1', [numericId]);
    return;
  }
  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (user) {
    user.ludo_losses = (Number(user.ludo_losses) || 0) + 1;
    saveJson(data);
  }
}

async function getLudoLeaderboard(limit = 10) {
  const lim = Math.min(50, Math.max(1, Number(limit) || 10));
  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT id, username, avatar, COALESCE(ludo_wins, 0) AS ludo_wins, COALESCE(ludo_losses, 0) AS ludo_losses
       FROM users
       WHERE COALESCE(ludo_wins, 0) > 0
       ORDER BY ludo_wins DESC, ludo_losses ASC, id ASC
       LIMIT $1`,
      [lim]
    );
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      avatar: r.avatar || null,
      wins: Number(r.ludo_wins) || 0,
      losses: Number(r.ludo_losses) || 0,
    }));
  }

  const data = loadJson();
  return data.users
    .filter((u) => (Number(u.ludo_wins) || 0) > 0)
    .sort((a, b) => {
      const wDiff = (Number(b.ludo_wins) || 0) - (Number(a.ludo_wins) || 0);
      if (wDiff !== 0) return wDiff;
      const lDiff = (Number(a.ludo_losses) || 0) - (Number(b.ludo_losses) || 0);
      if (lDiff !== 0) return lDiff;
      return (a.id || 0) - (b.id || 0);
    })
    .slice(0, lim)
    .map((u) => ({
      id: u.id,
      username: u.username,
      avatar: u.avatar || null,
      wins: Number(u.ludo_wins) || 0,
      losses: Number(u.ludo_losses) || 0,
    }));
}

// ---- 2048 High Scores & Leaderboard ----

async function update2048Best(id, score, maxTile = 0) {
  const numericId = Number(id);
  const nextScore = Math.max(0, Math.floor(Number(score) || 0));
  const nextTile = Math.max(0, Math.floor(Number(maxTile) || 0));
  if (!Number.isInteger(numericId) || numericId <= 0) return null;

  if (usePostgres) {
    const existing = await getUserById(numericId);
    if (!existing) return null;
    const prevBest = Number(existing.best_2048) || 0;
    const isNewBest = nextScore > prevBest;
    const { rows } = await pool.query(
      `UPDATE users
       SET best_2048 = GREATEST(COALESCE(best_2048, 0), $2),
           best_2048_tile = GREATEST(COALESCE(best_2048_tile, 0), $3)
       WHERE id = $1
       RETURNING best_2048, best_2048_tile`,
      [numericId, nextScore, nextTile]
    );
    const row = rows[0];
    return {
      best2048: Number(row.best_2048) || 0,
      best2048Tile: Number(row.best_2048_tile) || 0,
      isNewBest,
    };
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  if (!user) return null;
  const prevBest = Number(user.best_2048) || 0;
  const prevTile = Number(user.best_2048_tile) || 0;
  const isNewBest = nextScore > prevBest;
  user.best_2048 = Math.max(prevBest, nextScore);
  user.best_2048_tile = Math.max(prevTile, nextTile);
  saveJson(data);
  return {
    best2048: user.best_2048,
    best2048Tile: user.best_2048_tile,
    isNewBest,
  };
}

async function get2048Leaderboard(limit = 10) {
  const lim = Math.min(50, Math.max(1, Number(limit) || 10));

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT id, username, avatar, best_2048, best_2048_tile
       FROM users
       WHERE COALESCE(best_2048, 0) > 0
       ORDER BY best_2048 DESC, best_2048_tile DESC, id ASC
       LIMIT $1`,
      [lim]
    );
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      avatar: r.avatar || null,
      bestScore: Number(r.best_2048) || 0,
      bestTile: Number(r.best_2048_tile) || 0,
    }));
  }

  const data = loadJson();
  return data.users
    .filter((u) => (Number(u.best_2048) || 0) > 0)
    .sort((a, b) => {
      const sDiff = (Number(b.best_2048) || 0) - (Number(a.best_2048) || 0);
      if (sDiff !== 0) return sDiff;
      const tDiff = (Number(b.best_2048_tile) || 0) - (Number(a.best_2048_tile) || 0);
      if (tDiff !== 0) return tDiff;
      return (a.id || 0) - (b.id || 0);
    })
    .slice(0, lim)
    .map((u) => ({
      id: u.id,
      username: u.username,
      avatar: u.avatar || null,
      bestScore: Number(u.best_2048) || 0,
      bestTile: Number(u.best_2048_tile) || 0,
    }));
}

// ---- Friendships ----

async function getFriendshipBetween(userAId, userBId) {
  const a = Number(userAId);
  const b = Number(userBId);
  if (!Number.isInteger(a) || !Number.isInteger(b)) return null;

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT id, requester_id, addressee_id, status, created_at
       FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       LIMIT 1`,
      [a, b]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  return (
    data.friendships.find(
      (f) =>
        (f.requester_id === a && f.addressee_id === b) ||
        (f.requester_id === b && f.addressee_id === a)
    ) || null
  );
}

async function sendFriendRequest(requesterId, addresseeId) {
  const reqId = Number(requesterId);
  const addId = Number(addresseeId);

  if (reqId === addId) {
    const err = new Error('Cannot friend yourself');
    err.code = 'SELF_FRIEND';
    throw err;
  }

  const existing = await getFriendshipBetween(reqId, addId);
  if (existing) {
    if (existing.status === 'accepted') {
      const err = new Error('Already friends');
      err.code = 'ALREADY_FRIENDS';
      throw err;
    }
    // If the other person already sent us a request, accept it immediately!
    if (existing.requester_id === addId && existing.addressee_id === reqId) {
      const accepted = await acceptFriendshipById(existing.id, reqId);
      return { friendship: accepted, autoAccepted: true };
    }
    const err = new Error('Request already pending');
    err.code = 'REQUEST_EXISTS';
    throw err;
  }

  if (usePostgres) {
    const { rows } = await pool.query(
      `INSERT INTO friendships (requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending')
       RETURNING id, requester_id, addressee_id, status, created_at`,
      [reqId, addId]
    );
    return { friendship: rows[0], autoAccepted: false };
  }

  const data = loadJson();
  const friendship = {
    id: data.nextFriendshipId++,
    requester_id: reqId,
    addressee_id: addId,
    status: 'pending',
    created_at: new Date().toISOString(),
  };
  data.friendships.push(friendship);
  saveJson(data);
  return { friendship, autoAccepted: false };
}

async function acceptFriendshipById(friendshipId, actingUserId) {
  const fid = Number(friendshipId);
  const uid = Number(actingUserId);

  if (usePostgres) {
    const { rows } = await pool.query(
      `UPDATE friendships
       SET status = 'accepted'
       WHERE id = $1 AND addressee_id = $2 AND status = 'pending'
       RETURNING id, requester_id, addressee_id, status, created_at`,
      [fid, uid]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  const f = data.friendships.find(
    (item) => item.id === fid && item.addressee_id === uid && item.status === 'pending'
  );
  if (!f) return null;
  f.status = 'accepted';
  saveJson(data);
  return f;
}

async function deleteFriendshipById(friendshipId, actingUserId) {
  const fid = Number(friendshipId);
  const uid = Number(actingUserId);

  if (usePostgres) {
    const { rows } = await pool.query(
      `DELETE FROM friendships
       WHERE id = $1 AND (requester_id = $2 OR addressee_id = $2)
       RETURNING id, requester_id, addressee_id, status`,
      [fid, uid]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  const idx = data.friendships.findIndex(
    (item) => item.id === fid && (item.requester_id === uid || item.addressee_id === uid)
  );
  if (idx === -1) return null;
  const [removed] = data.friendships.splice(idx, 1);
  saveJson(data);
  return removed;
}

async function removeFriendBetween(userId, friendId) {
  const u = Number(userId);
  const f = Number(friendId);

  if (usePostgres) {
    const { rows } = await pool.query(
      `DELETE FROM friendships
       WHERE (requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1)
       RETURNING id, requester_id, addressee_id, status`,
      [u, f]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  const idx = data.friendships.findIndex(
    (item) =>
      (item.requester_id === u && item.addressee_id === f) ||
      (item.requester_id === f && item.addressee_id === u)
  );
  if (idx === -1) return null;
  const [removed] = data.friendships.splice(idx, 1);
  saveJson(data);
  return removed;
}

async function getFriendsOverview(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { friends: [], incoming: [], outgoing: [] };
  }

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT f.id AS friendship_id,
              f.requester_id,
              f.addressee_id,
              f.status,
              u.id AS user_id,
              u.username,
              u.avatar,
              u.wins,
              u.losses
       FROM friendships f
       JOIN users u
         ON u.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
       WHERE f.requester_id = $1 OR f.addressee_id = $1
       ORDER BY u.username ASC`,
      [uid]
    );

    const friends = [];
    const incoming = [];
    const outgoing = [];

    for (const r of rows) {
      const entry = {
        friendshipId: r.friendship_id,
        id: r.user_id,
        username: r.username,
        avatar: r.avatar || null,
        wins: r.wins,
        losses: r.losses,
      };
      if (r.status === 'accepted') {
        friends.push(entry);
      } else if (r.addressee_id === uid) {
        incoming.push(entry);
      } else {
        outgoing.push(entry);
      }
    }
    return { friends, incoming, outgoing };
  }

  const data = loadJson();
  const usersById = new Map(data.users.map((u) => [u.id, u]));
  const friends = [];
  const incoming = [];
  const outgoing = [];

  for (const f of data.friendships) {
    if (f.requester_id !== uid && f.addressee_id !== uid) continue;
    const otherId = f.requester_id === uid ? f.addressee_id : f.requester_id;
    const other = usersById.get(otherId);
    if (!other) continue;
    const entry = {
      friendshipId: f.id,
      id: other.id,
      username: other.username,
      avatar: other.avatar || null,
      wins: other.wins,
      losses: other.losses,
    };
    if (f.status === 'accepted') {
      friends.push(entry);
    } else if (f.addressee_id === uid) {
      incoming.push(entry);
    } else {
      outgoing.push(entry);
    }
  }

  friends.sort((a, b) => a.username.localeCompare(b.username));
  incoming.sort((a, b) => a.username.localeCompare(b.username));
  outgoing.sort((a, b) => a.username.localeCompare(b.username));

  return { friends, incoming, outgoing };
}

async function getAcceptedFriendIds(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return [];

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT CASE WHEN requester_id = $1 THEN addressee_id ELSE requester_id END AS friend_id
       FROM friendships
       WHERE status = 'accepted' AND (requester_id = $1 OR addressee_id = $1)`,
      [uid]
    );
    return rows.map((r) => r.friend_id);
  }

  const data = loadJson();
  const ids = [];
  for (const f of data.friendships) {
    if (f.status !== 'accepted') continue;
    if (f.requester_id === uid) ids.push(f.addressee_id);
    else if (f.addressee_id === uid) ids.push(f.requester_id);
  }
  return ids;
}

async function areFriends(userAId, userBId) {
  const existing = await getFriendshipBetween(userAId, userBId);
  return Boolean(existing && existing.status === 'accepted');
}

// ---- Sudoku Sessions, Completions & Leaderboard ----

function normalizeSudokuSession(row) {
  if (!row) return null;
  let elims = {};
  if (row.hint_eliminations && typeof row.hint_eliminations === 'object') {
    elims = row.hint_eliminations;
  } else if (typeof row.hint_eliminations === 'string') {
    try {
      elims = JSON.parse(row.hint_eliminations);
    } catch {
      elims = {};
    }
  }
  return {
    id: row.id,
    userId: row.user_id !== null && row.user_id !== undefined ? Number(row.user_id) : null,
    puzzleId: row.puzzle_id,
    level: Number(row.level),
    startedAt: new Date(row.started_at).toISOString(),
    usedHint: Boolean(row.used_hint),
    hintEliminations: elims,
    mistakes: Number(row.mistakes) || 0,
    failedAt: row.failed_at ? new Date(row.failed_at).toISOString() : null,
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    elapsedMs: row.elapsed_ms !== null && row.elapsed_ms !== undefined ? Number(row.elapsed_ms) : null,
  };
}

async function createSudokuSession({ id, userId = null, puzzleId, level, startedAt = new Date().toISOString() }) {
  const uid = userId !== null && userId !== undefined && Number(userId) > 0 ? Number(userId) : null;
  const lvl = Number(level);

  if (usePostgres) {
    const { rows } = await pool.query(
      `INSERT INTO sudoku_sessions (id, user_id, puzzle_id, level, started_at, used_hint, hint_eliminations, mistakes)
       VALUES ($1, $2, $3, $4, $5, FALSE, '{}'::jsonb, 0)
       RETURNING id, user_id, puzzle_id, level, started_at, used_hint, hint_eliminations, mistakes, failed_at, completed_at, elapsed_ms`,
      [id, uid, puzzleId, lvl, startedAt]
    );
    return normalizeSudokuSession(rows[0]);
  }

  const data = loadJson();
  const rec = {
    id,
    user_id: uid,
    puzzle_id: puzzleId,
    level: lvl,
    started_at: startedAt,
    used_hint: false,
    hint_eliminations: {},
    mistakes: 0,
    failed_at: null,
    completed_at: null,
    elapsed_ms: null,
  };
  data.sudokuSessions.push(rec);
  saveJson(data);
  return normalizeSudokuSession(rec);
}

async function getSudokuSession(sessionId) {
  const sid = String(sessionId || '').trim();
  if (!sid) return null;

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT id, user_id, puzzle_id, level, started_at, used_hint, hint_eliminations, mistakes, failed_at, completed_at, elapsed_ms
       FROM sudoku_sessions
       WHERE id = $1`,
      [sid]
    );
    return normalizeSudokuSession(rows[0] || null);
  }

  const data = loadJson();
  const found = data.sudokuSessions.find((s) => s.id === sid);
  return normalizeSudokuSession(found || null);
}

async function markSudokuSessionHint(sessionId, nextEliminations = null) {
  const sid = String(sessionId || '').trim();
  if (!sid) return null;

  if (usePostgres) {
    const { rows } = await pool.query(
      `UPDATE sudoku_sessions
       SET used_hint = TRUE,
           hint_eliminations = COALESCE($2::jsonb, hint_eliminations)
       WHERE id = $1 AND completed_at IS NULL AND failed_at IS NULL
       RETURNING id, user_id, puzzle_id, level, started_at, used_hint, hint_eliminations, mistakes, failed_at, completed_at, elapsed_ms`,
      [sid, nextEliminations ? JSON.stringify(nextEliminations) : null]
    );
    return normalizeSudokuSession(rows[0] || null);
  }

  const data = loadJson();
  const s = data.sudokuSessions.find((item) => item.id === sid && !item.completed_at && !item.failed_at);
  if (!s) return null;
  s.used_hint = true;
  if (nextEliminations && typeof nextEliminations === 'object') {
    s.hint_eliminations = nextEliminations;
  }
  saveJson(data);
  return normalizeSudokuSession(s);
}

async function recordSudokuSessionMistake(sessionId, { maxMistakes = 3, elapsedMs = null } = {}) {
  const sid = String(sessionId || '').trim();
  if (!sid) return null;
  const limit = Math.max(0, Math.floor(Number(maxMistakes) || 3));
  const nowIso = new Date().toISOString();

  if (usePostgres) {
    const { rows } = await pool.query(
      `UPDATE sudoku_sessions
       SET mistakes = COALESCE(mistakes, 0) + 1,
           failed_at = CASE WHEN COALESCE(mistakes, 0) + 1 > $2 THEN $3::timestamptz ELSE failed_at END,
           elapsed_ms = CASE WHEN COALESCE(mistakes, 0) + 1 > $2 THEN COALESCE($4::int, elapsed_ms) ELSE elapsed_ms END
       WHERE id = $1 AND completed_at IS NULL AND failed_at IS NULL
       RETURNING id, user_id, puzzle_id, level, started_at, used_hint, hint_eliminations, mistakes, failed_at, completed_at, elapsed_ms`,
      [sid, limit, nowIso, elapsedMs !== null ? Math.max(1000, Math.floor(elapsedMs)) : null]
    );
    return normalizeSudokuSession(rows[0] || null);
  }

  const data = loadJson();
  const s = data.sudokuSessions.find((item) => item.id === sid && !item.completed_at && !item.failed_at);
  if (!s) return null;
  s.mistakes = (Number(s.mistakes) || 0) + 1;
  if (s.mistakes > limit) {
    s.failed_at = nowIso;
    if (elapsedMs !== null) s.elapsed_ms = Math.max(1000, Math.floor(elapsedMs));
  }
  saveJson(data);
  return normalizeSudokuSession(s);
}

async function completeSudokuSession({ sessionId, elapsedMs, completedAt = new Date().toISOString() }) {
  const sid = String(sessionId || '').trim();
  const elapsed = Math.max(1000, Math.floor(Number(elapsedMs) || 1000));

  if (usePostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE sudoku_sessions
         SET completed_at = $2,
             elapsed_ms = $3
         WHERE id = $1 AND completed_at IS NULL AND failed_at IS NULL AND COALESCE(mistakes, 0) <= 3
         RETURNING id, user_id, puzzle_id, level, started_at, used_hint, hint_eliminations, mistakes, failed_at, completed_at, elapsed_ms`,
        [sid, completedAt, elapsed]
      );
      if (!rows.length) {
        await client.query('ROLLBACK');
        return { alreadyCompleted: true };
      }
      const session = normalizeSudokuSession(rows[0]);
      let isNewBest = false;
      let bestTimeMs = null;

      if (session.userId) {
        if (!session.usedHint) {
          const prevRes = await client.query(
            `SELECT MIN(elapsed_ms) AS min_ms
             FROM sudoku_completions
             WHERE user_id = $1 AND level = $2 AND used_hint = FALSE`,
            [session.userId, session.level]
          );
          const prevMin = prevRes.rows[0] && prevRes.rows[0].min_ms !== null
            ? Number(prevRes.rows[0].min_ms)
            : null;
          isNewBest = prevMin === null || elapsed < prevMin;
          bestTimeMs = prevMin === null ? elapsed : Math.min(prevMin, elapsed);
        }

        await client.query(
          `INSERT INTO sudoku_completions (session_id, user_id, puzzle_id, level, elapsed_ms, used_hint, completed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [session.id, session.userId, session.puzzleId, session.level, elapsed, session.usedHint, completedAt]
        );
      }

      await client.query('COMMIT');
      return { alreadyCompleted: false, session, isNewBest, bestTimeMs };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const data = loadJson();
  const s = data.sudokuSessions.find((item) => item.id === sid);
  if (!s) return { notFound: true };
  if (s.failed_at || (Number(s.mistakes) || 0) > 3) return { failed: true };
  if (s.completed_at) return { alreadyCompleted: true };

  s.completed_at = completedAt;
  s.elapsed_ms = elapsed;
  const session = normalizeSudokuSession(s);

  let isNewBest = false;
  let bestTimeMs = null;

  if (session.userId) {
    if (!session.usedHint) {
      const prevTimes = data.sudokuCompletions
        .filter((c) => c.user_id === session.userId && c.level === session.level && !c.used_hint)
        .map((c) => Number(c.elapsed_ms));
      const prevMin = prevTimes.length ? Math.min(...prevTimes) : null;
      isNewBest = prevMin === null || elapsed < prevMin;
      bestTimeMs = prevMin === null ? elapsed : Math.min(prevMin, elapsed);
    }

    data.sudokuCompletions.push({
      id: data.nextSudokuCompletionId++,
      session_id: session.id,
      user_id: session.userId,
      puzzle_id: session.puzzleId,
      level: session.level,
      elapsed_ms: elapsed,
      used_hint: session.usedHint,
      completed_at: completedAt,
    });
  }

  saveJson(data);
  return { alreadyCompleted: false, session, isNewBest, bestTimeMs };
}

async function getUserSeenSudokuPuzzleIds(userId, level) {
  const uid = Number(userId);
  const lvl = Number(level);
  if (!Number.isInteger(uid) || uid <= 0) return [];

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT DISTINCT puzzle_id FROM sudoku_sessions WHERE user_id = $1 AND level = $2`,
      [uid, lvl]
    );
    return rows.map((r) => r.puzzle_id);
  }

  const data = loadJson();
  const set = new Set();
  for (const s of data.sudokuSessions) {
    if (s.user_id === uid && Number(s.level) === lvl) {
      set.add(s.puzzle_id);
    }
  }
  return Array.from(set);
}

async function getSudokuLeaderboard(level, limit = 10) {
  const lvl = Number(level);
  if (!Number.isInteger(lvl) || lvl < 1 || lvl > 4) return [];
  const lim = Math.min(50, Math.max(1, Number(limit) || 10));

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.avatar,
              MIN(c.elapsed_ms) AS best_time_ms,
              COUNT(*)::int AS ranked_wins,
              MIN(c.completed_at) AS first_achieved_at
       FROM sudoku_completions c
       JOIN users u ON u.id = c.user_id
       WHERE c.level = $1 AND c.used_hint = FALSE
       GROUP BY u.id, u.username, u.avatar
       ORDER BY best_time_ms ASC, first_achieved_at ASC, u.id ASC
       LIMIT $2`,
      [lvl, lim]
    );
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      avatar: r.avatar || null,
      bestTimeMs: Number(r.best_time_ms),
      rankedWins: Number(r.ranked_wins) || 1,
    }));
  }

  const data = loadJson();
  const usersById = new Map(data.users.map((u) => [u.id, u]));
  const bestByUser = new Map();

  for (const c of data.sudokuCompletions) {
    if (Number(c.level) !== lvl || c.used_hint) continue;
    const u = usersById.get(c.user_id);
    if (!u) continue;
    const prev = bestByUser.get(c.user_id);
    const ms = Number(c.elapsed_ms);
    const ts = new Date(c.completed_at).getTime() || 0;
    if (!prev) {
      bestByUser.set(c.user_id, {
        id: u.id,
        username: u.username,
        avatar: u.avatar || null,
        bestTimeMs: ms,
        rankedWins: 1,
        achievedTs: ts,
      });
    } else {
      prev.rankedWins += 1;
      if (ms < prev.bestTimeMs || (ms === prev.bestTimeMs && ts < prev.achievedTs)) {
        prev.bestTimeMs = ms;
        prev.achievedTs = ts;
      }
    }
  }

  return Array.from(bestByUser.values())
    .sort((a, b) => {
      if (a.bestTimeMs !== b.bestTimeMs) return a.bestTimeMs - b.bestTimeMs;
      if (a.achievedTs !== b.achievedTs) return a.achievedTs - b.achievedTs;
      return a.id - b.id;
    })
    .slice(0, lim)
    .map(({ id, username, avatar, bestTimeMs, rankedWins }) => ({
      id,
      username,
      avatar,
      bestTimeMs,
      rankedWins,
    }));
}

async function getUserSudokuSummary(userId) {
  const uid = Number(userId);
  const empty = {
    totalSolved: 0,
    rankedSolved: 0,
    bestTimes: { 1: null, 2: null, 3: null, 4: null },
    solvedByLevel: { 1: 0, 2: 0, 3: 0, 4: 0 },
  };
  if (!Number.isInteger(uid) || uid <= 0) return empty;

  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT level,
              COUNT(*)::int AS total_cnt,
              COUNT(*) FILTER (WHERE used_hint = FALSE)::int AS ranked_cnt,
              MIN(elapsed_ms) FILTER (WHERE used_hint = FALSE) AS best_ms
       FROM sudoku_completions
       WHERE user_id = $1
       GROUP BY level`,
      [uid]
    );
    for (const r of rows) {
      const lvl = Number(r.level);
      if (lvl >= 1 && lvl <= 4) {
        empty.solvedByLevel[lvl] = Number(r.total_cnt) || 0;
        empty.totalSolved += Number(r.total_cnt) || 0;
        empty.rankedSolved += Number(r.ranked_cnt) || 0;
        empty.bestTimes[lvl] = r.best_ms !== null && r.best_ms !== undefined ? Number(r.best_ms) : null;
      }
    }
    return empty;
  }

  const data = loadJson();
  for (const c of data.sudokuCompletions) {
    if (c.user_id !== uid) continue;
    const lvl = Number(c.level);
    if (lvl < 1 || lvl > 4) continue;
    empty.totalSolved += 1;
    empty.solvedByLevel[lvl] += 1;
    if (!c.used_hint) {
      empty.rankedSolved += 1;
      const ms = Number(c.elapsed_ms);
      if (empty.bestTimes[lvl] === null || ms < empty.bestTimes[lvl]) {
        empty.bestTimes[lvl] = ms;
      }
    }
  }
  return empty;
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
  getUserByGoogleId,
  createUser,
  findOrCreateOAuthUser,
  linkOAuthToUser,
  updateUserAvatar,
  updateUsername,
  incrementWins,
  incrementLosses,
  incrementCaroWins,
  incrementCaroLosses,
  incrementChessWins,
  incrementChessLosses,
  incrementChessDraws,
  incrementXiangqiWins,
  incrementXiangqiLosses,
  incrementXiangqiDraws,
  incrementLudoWins,
  incrementLudoLosses,
  getLudoLeaderboard,
  update2048Best,
  get2048Leaderboard,
  getFriendshipBetween,
  sendFriendRequest,
  acceptFriendshipById,
  deleteFriendshipById,
  removeFriendBetween,
  getFriendsOverview,
  getAcceptedFriendIds,
  areFriends,
  createSudokuSession,
  getSudokuSession,
  markSudokuSessionHint,
  recordSudokuSessionMistake,
  completeSudokuSession,
  getUserSeenSudokuPuzzleIds,
  getSudokuLeaderboard,
  getUserSudokuSummary,
};
