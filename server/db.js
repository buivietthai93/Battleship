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
  return { nextId: 1, users: [], nextFriendshipId: 1, friendships: [] };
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
        password_hash TEXT NOT NULL,
        avatar TEXT,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT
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

async function getUserByUsername(username) {
  if (usePostgres) {
    const { rows } = await pool.query(
      'SELECT id, username, password_hash, avatar, wins, losses, created_at FROM users WHERE username = $1',
      [username]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  const user = data.users.find((u) => u.username === username);
  return user ? { ...user, avatar: user.avatar || null } : null;
}

async function getUserById(id) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;

  if (usePostgres) {
    const { rows } = await pool.query(
      'SELECT id, username, password_hash, avatar, wins, losses, created_at FROM users WHERE id = $1',
      [numericId]
    );
    return rows[0] || null;
  }

  const data = loadJson();
  const user = data.users.find((u) => u.id === numericId);
  return user ? { ...user, avatar: user.avatar || null } : null;
}

async function createUser(username, passwordHash) {
  if (usePostgres) {
    try {
      const { rows } = await pool.query(
        `INSERT INTO users (username, password_hash)
         VALUES ($1, $2)
         RETURNING id, username, password_hash, avatar, wins, losses, created_at`,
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
    avatar: null,
    wins: 0,
    losses: 0,
    created_at: new Date().toISOString(),
  };
  data.users.push(user);
  saveJson(data);
  return user;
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
  updateUserAvatar,
  incrementWins,
  incrementLosses,
  getFriendshipBetween,
  sendFriendRequest,
  acceptFriendshipById,
  deleteFriendshipById,
  removeFriendBetween,
  getFriendsOverview,
  getAcceptedFriendIds,
  areFriends,
};
