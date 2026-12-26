require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

const db = require('./db');
const { createAuthRouter, JWT_SECRET } = require('./auth');
const { createOAuthRouter } = require('./oauth');
const { createFriendsRouter } = require('./friends');
const { createGamesRouter } = require('./games');
const { attachSolo2048 } = require('./solo2048');
const { attachSoloSudoku } = require('./soloSudoku');
const { attachLudo } = require('./ludo');
const { attachCaro } = require('./caro');
const { attachChess } = require('./chess');
const { attachXiangqi } = require('./xiangqi');
const { SHIPS, BOARD_SIZE, validatePlacement, allCells, randomShipPlacement } = require('./game');

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '512kb' }));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// ---- In-memory matchmaking, private lobbies, presence & game state ----
// (Fine for a single server instance. For multiple instances you'd move
// this to Redis or similar.)
const TURN_DURATION_MS = 30000;

const BOT_CHAT_REPLIES = [
  '🤖 Đang quét radar tìm hạm đội của bạn...',
  '🤖 Bắn chuẩn đấy, thuyền trưởng!',
  '🤖 Hệ thống AI đã khóa tọa độ tiếp theo.',
  '🤖 Để xem ai chìm trước nhé!',
];

let queue = []; // sockets waiting for an opponent
const rooms = new Map(); // roomId -> active battle room state
const codeRooms = new Map(); // roomCode -> { code, host: socket, guest: socket | null }
const rematchOffers = new Map(); // matchId -> { players: [s1, s2], pendingBy: number | null, timeout }
const onlineUsers = new Map(); // userId -> Set<socket>
let solo2048 = null;
let soloSudoku = null;
let ludoGame = null;
let caroGame = null;
let chessGame = null;
let xiangqiGame = null;

function emitToUser(userId, event, payload) {
  const uid = Number(userId);
  const sockets = onlineUsers.get(uid);
  if (!sockets) return;
  for (const s of sockets) {
    if (s.connected) s.emit(event, payload);
  }
}

function getUserPresence(userId) {
  const uid = Number(userId);
  const sockets = onlineUsers.get(uid);
  if (!sockets || sockets.size === 0) return 'offline';

  let inRoom = false;
  for (const s of sockets) {
    if (!s.connected) continue;
    if (
      (s.roomId && rooms.has(s.roomId)) ||
      (solo2048 && solo2048.isInGame(s)) ||
      (soloSudoku && soloSudoku.isInGame(s)) ||
      (ludoGame && ludoGame.isInGame(s)) ||
      (caroGame && caroGame.isInGame(s)) ||
      (chessGame && chessGame.isInGame(s)) ||
      (xiangqiGame && xiangqiGame.isInGame(s))
    ) return 'in_game';
    if (
      (s.lobbyCode && codeRooms.has(s.lobbyCode)) ||
      (solo2048 && solo2048.isInRoom(s)) ||
      (soloSudoku && soloSudoku.isInRoom(s)) ||
      (ludoGame && ludoGame.isInRoom(s)) ||
      (caroGame && caroGame.isInRoom(s)) ||
      (chessGame && chessGame.isInRoom(s)) ||
      (xiangqiGame && xiangqiGame.isInRoom(s))
    ) inRoom = true;
  }
  return inRoom ? 'in_room' : 'online';
}

async function notifyFriendsPresence(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;
  try {
    const friendIds = await db.getAcceptedFriendIds(uid);
    const presence = getUserPresence(uid);
    const payload = { userId: uid, presence, online: presence !== 'offline' };
    for (const fid of friendIds) {
      emitToUser(fid, 'friend_presence', payload);
    }
  } catch (err) {
    console.error('[PRESENCE] Lỗi cập nhật trạng thái bạn bè:', err.message);
  }
}

function publicPlayerInfo(socket) {
  return {
    id: socket.user.id,
    username: socket.user.username,
    avatar: socket.user.avatar || null,
    wins: socket.user.wins || 0,
    losses: socket.user.losses || 0,
    isGuest: !socket.user.id,
  };
}

async function handleAvatarUpdated(userId, avatar) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;

  const sockets = onlineUsers.get(uid);
  const refreshedLobbies = new Set();
  if (sockets) {
    for (const s of sockets) {
      if (s.user) s.user.avatar = avatar || null;
      if (s.connected) {
        s.emit('avatar_updated', { avatar: avatar || null });
      }
      if (s.lobbyCode && !refreshedLobbies.has(s.lobbyCode)) {
        const lobby = codeRooms.get(s.lobbyCode);
        if (lobby) {
          refreshedLobbies.add(s.lobbyCode);
          emitRoomState(lobby);
        }
      }
    }
  }

  try {
    const friendIds = await db.getAcceptedFriendIds(uid);
    for (const fid of friendIds) {
      emitToUser(fid, 'friends_updated');
    }
  } catch (err) {
    console.error('[AVATAR] Lỗi đồng bộ ảnh đại diện tới bạn bè:', err.message);
  }
}

async function handleUsernameUpdated(userId, username) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;

  const sockets = onlineUsers.get(uid);
  const refreshedLobbies = new Set();
  if (sockets) {
    for (const s of sockets) {
      if (s.user) s.user.username = username;
      if (s.connected) {
        s.emit('username_updated', { username });
      }
      if (s.lobbyCode && !refreshedLobbies.has(s.lobbyCode)) {
        const lobby = codeRooms.get(s.lobbyCode);
        if (lobby) {
          refreshedLobbies.add(s.lobbyCode);
          emitRoomState(lobby);
        }
      }
    }
  }

  try {
    const friendIds = await db.getAcceptedFriendIds(uid);
    for (const fid of friendIds) {
      emitToUser(fid, 'friends_updated');
    }
  } catch (err) {
    console.error('[USER] Lỗi đồng bộ tên người dùng tới bạn bè:', err.message);
  }
}

function emitRoomState(lobby) {
  if (lobby.host && lobby.host.connected) {
    lobby.host.emit('room_state', {
      code: lobby.code,
      isHost: true,
      self: publicPlayerInfo(lobby.host),
      opponent: lobby.guest ? publicPlayerInfo(lobby.guest) : null,
    });
  }
  if (lobby.guest && lobby.guest.connected) {
    lobby.guest.emit('room_state', {
      code: lobby.code,
      isHost: false,
      self: publicPlayerInfo(lobby.guest),
      opponent: publicPlayerInfo(lobby.host),
    });
  }
}

function leaveAnyPrivateLobby(socket, { notifyOther = true } = {}) {
  const code = socket.lobbyCode;
  if (!code) return;

  const lobby = codeRooms.get(code);
  socket.lobbyCode = null;
  if (!lobby) return;

  if (lobby.host === socket) {
    codeRooms.delete(code);
    const guest = lobby.guest;
    lobby.guest = null;
    if (guest) {
      guest.lobbyCode = null;
      if (notifyOther && guest.connected) {
        guest.emit('room_closed', { message: 'Chủ phòng đã hủy phòng.' });
      }
      notifyFriendsPresence(guest.user.id);
    }
    notifyFriendsPresence(socket.user.id);
    return;
  }

  if (lobby.guest === socket) {
    lobby.guest = null;
    emitRoomState(lobby);
    if (notifyOther && lobby.host && lobby.host.connected) {
      lobby.host.emit('room_notice', { message: `${socket.user.username} đã rời phòng.` });
    }
    notifyFriendsPresence(socket.user.id);
  }
}

// ---- Legal pages (/privacy, /terms) for Google OAuth ----
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderLegalPage({ title, heading, updatedAt, activePath, bodyHtml }) {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)} — DRAKENGAME</title>
<style>
  :root {
    --bg-top: #e6f1f8;
    --bg-bot: #c3dcee;
    --card: #ffffff;
    --line: #9cbdd6;
    --ink: #15303f;
    --dim: #5c7a8d;
    --accent: #f2891b;
    --accent-2: #e8690f;
    --link: #2f74b8;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    color: var(--ink);
    background: linear-gradient(180deg, var(--bg-top) 0%, var(--bg-bot) 100%);
    line-height: 1.65;
  }
  .wrap {
    max-width: 780px;
    margin: 0 auto;
    padding: 32px 18px 48px;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 20px;
  }
  .brand {
    font-size: 20px;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: var(--ink);
    text-decoration: none;
  }
  .brand span { color: var(--accent-2); }
  .nav {
    display: flex;
    gap: 14px;
    font-size: 14px;
  }
  .nav a {
    color: var(--link);
    text-decoration: none;
    font-weight: 600;
  }
  .nav a.active {
    color: var(--accent-2);
    text-decoration: underline;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 28px 26px;
    box-shadow: 0 8px 24px rgba(15, 38, 52, 0.08);
  }
  h1 {
    margin: 0 0 6px;
    font-size: 26px;
    color: var(--ink);
  }
  .updated {
    margin: 0 0 22px;
    font-size: 13px;
    color: var(--dim);
  }
  h2 {
    margin: 22px 0 8px;
    font-size: 17px;
    color: var(--ink);
  }
  p, li { font-size: 15px; }
  ul { padding-left: 20px; margin: 6px 0 12px; }
  li { margin-bottom: 6px; }
  a { color: var(--link); }
  .back-btn {
    display: inline-block;
    margin-top: 24px;
    padding: 10px 18px;
    border-radius: 6px;
    background: linear-gradient(180deg, var(--accent), var(--accent-2));
    color: #fff;
    font-weight: 700;
    text-decoration: none;
    font-size: 14px;
  }
</style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <a class="brand" href="/">🐉 DRAKEN<span>GAME</span></a>
      <nav class="nav">
        <a href="/">Trang chủ</a>
        <a href="/privacy" class="${activePath === '/privacy' ? 'active' : ''}">Chính sách bảo mật</a>
        <a href="/terms" class="${activePath === '/terms' ? 'active' : ''}">Điều khoản sử dụng</a>
      </nav>
    </div>
    <article class="card">
      <h1>${escapeHtml(heading)}</h1>
      <p class="updated">Cập nhật lần cuối: ${escapeHtml(updatedAt)}</p>
      ${bodyHtml}
      <a class="back-btn" href="/">← Quay lại trò chơi</a>
    </article>
  </div>
</body>
</html>`;
}

// ---- HTTP Routes ----
app.get('/privacy', (req, res) => {
  const contactEmail = (process.env.CONTACT_EMAIL || '').trim();
  const contactLine = contactEmail
    ? `email <a href="mailto:${escapeHtml(contactEmail)}">${escapeHtml(contactEmail)}</a>`
    : 'quản trị viên ứng dụng DRAKENGAME qua thông tin liên hệ nhà phát triển';

  res.type('html').send(
    renderLegalPage({
      title: 'Chính sách bảo mật (Privacy Policy)',
      heading: 'Chính sách bảo mật — DRAKENGAME',
      updatedAt: '2026',
      activePath: '/privacy',
      bodyHtml: `
        <p><strong>DRAKENGAME</strong> tôn trọng quyền riêng tư của người chơi. Tài liệu này mô tả những dữ liệu chúng tôi thu thập, mục đích sử dụng và cách bạn yêu cầu xóa dữ liệu khi sử dụng các trò chơi trên cổng DRAKENGAME (Hải Chiến, 2048 và các trò chơi khác).</p>

        <h2>1. Dữ liệu chúng tôi thu thập</h2>
        <ul>
          <li><strong>Tài khoản đăng ký trực tiếp:</strong> tên đăng nhập, mật khẩu (được mã hóa một chiều bằng bcrypt), ảnh đại diện bạn tự chọn, thành tích và điểm số trong các trò chơi.</li>
          <li><strong>Đăng nhập bằng Google:</strong> mã định danh Google (Google ID), tên hiển thị, địa chỉ email và ảnh đại diện cơ bản (phạm vi <code>openid email profile</code>).</li>
          <li><strong>Dữ liệu trò chơi:</strong> danh sách bạn bè, thống kê thắng/thua Hải Chiến và điểm kỷ lục 2048.</li>
        </ul>

        <h2>2. Mục đích sử dụng dữ liệu</h2>
        <ul>
          <li>Xác thực đăng nhập và duy trì phiên chơi của bạn.</li>
          <li>Hiển thị tên, ảnh đại diện, chiến tích thắng/thua và hỗ trợ kết bạn, mời chơi cùng bạn bè.</li>
          <li>Chúng tôi <strong>không bán</strong>, cho thuê hoặc chia sẻ dữ liệu cá nhân của bạn cho bên thứ ba vì mục đích quảng cáo.</li>
        </ul>

        <h2>3. Lưu trữ và bảo mật</h2>
        <p>Thông tin tài khoản được lưu trong cơ sở dữ liệu bảo mật; mật khẩu luôn được băm bằng <code>bcrypt</code> và phiên đăng nhập được bảo vệ bằng JWT cùng cookie OAuth <code>HttpOnly</code>.</p>

        <h2>4. Thu hồi quyền và yêu cầu xóa dữ liệu (Data Deletion)</h2>
        <ul>
          <li>Bạn có thể thu hồi quyền truy cập của ứng dụng bất cứ lúc nào trong phần cài đặt tài khoản <strong>Google</strong> (Security &rarr; Third-party apps).</li>
          <li>Để yêu cầu xóa vĩnh viễn tài khoản và toàn bộ dữ liệu liên quan khỏi hệ thống của chúng tôi, vui lòng liên hệ ${contactLine} kèm tên đăng nhập hoặc email/ID đã dùng để đăng nhập. Yêu cầu sẽ được xử lý trong vòng 7 ngày làm việc.</li>
        </ul>
      `,
    })
  );
});

app.get('/terms', (req, res) => {
  res.type('html').send(
    renderLegalPage({
      title: 'Điều khoản sử dụng (Terms of Service)',
      heading: 'Điều khoản sử dụng — DRAKENGAME',
      updatedAt: '2026',
      activePath: '/terms',
      bodyHtml: `
        <p>Khi truy cập và chơi tại <strong>DRAKENGAME</strong>, bạn đồng ý tuân thủ các điều khoản sử dụng dưới đây.</p>

        <h2>1. Mục đích dịch vụ</h2>
        <p>DRAKENGAME là cổng trò chơi trực tuyến miễn phí (bao gồm Hải Chiến, 2048 và nhiều trò chơi khác) phục vụ nhu cầu giải trí. Bạn có thể chơi với tư cách khách hoặc đăng nhập bằng tài khoản tạo trực tiếp hoặc Google để lưu thành tích, bảng xếp hạng và kết bạn.</p>

        <h2>2. Tài khoản người chơi</h2>
        <ul>
          <li>Bạn chịu trách nhiệm bảo mật thông tin đăng nhập của mình.</li>
          <li>Không đặt tên người dùng hoặc sử dụng ảnh đại diện chứa nội dung phản cảm, vi phạm pháp luật hoặc giả mạo người khác.</li>
        </ul>

        <h2>3. Quy tắc ứng xử và chống gian lận</h2>
        <ul>
          <li>Không sử dụng phần mềm can thiệp, tấn công máy chủ hoặc khai thác lỗ hổng gây ảnh hưởng đến trải nghiệm của người chơi khác.</li>
          <li>Chúng tôi có quyền tạm khóa hoặc xóa tài khoản vi phạm các quy tắc này.</li>
        </ul>

        <h2>4. Thay đổi và giới hạn trách nhiệm</h2>
        <p>Trò chơi được cung cấp theo nguyên trạng ("as-is"). Chúng tôi có thể cập nhật, bảo trì hoặc thay đổi tính năng và điều khoản khi cần thiết. Việc xử lý thông tin cá nhân tuân theo <a href="/privacy">Chính sách bảo mật</a>.</p>
      `,
    })
  );
});

app.get('/api/health', async (req, res) => {
  try {
    await db.healthCheck();
    res.json({ ok: true, storage: db.getStorageMode() });
  } catch (err) {
    console.error('[HEALTH] Kiểm tra database thất bại:', err.message);
    res.status(503).json({ ok: false, storage: db.getStorageMode(), error: 'Database unavailable' });
  }
});

app.use('/api/auth', createOAuthRouter());
app.use('/api', createAuthRouter({ onAvatarUpdated: handleAvatarUpdated, onUsernameUpdated: handleUsernameUpdated }));
app.use('/api/friends', createFriendsRouter({ getUserPresence, emitToUser }));
app.use('/api/games', createGamesRouter());
app.use(express.static(path.join(__dirname, '..', 'public')));

// ---- Matchmaking & game helpers ----
function makeRoomId() {
  return 'room_' + Math.random().toString(36).slice(2, 10);
}

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (codeRooms.has(code));
  return code;
}

function startGameBetween(p1, p2) {
  const roomId = makeRoomId();
  rooms.set(roomId, {
    players: [p1, p2],
    boards: [null, null],
    ready: [false, false],
    turn: 0,
  });
  p1.roomId = roomId;
  p2.roomId = roomId;

  p1.emit('matched', {
    roomId,
    ships: SHIPS,
    opponent: p2.user.username,
    opponentAvatar: p2.user.avatar || null,
  });
  p2.emit('matched', {
    roomId,
    ships: SHIPS,
    opponent: p1.user.username,
    opponentAvatar: p1.user.avatar || null,
  });

  notifyFriendsPresence(p1.user.id);
  notifyFriendsPresence(p2.user.id);
}

function tryMatch() {
  while (queue.length >= 2) {
    const p1 = queue.shift();
    const p2 = queue.shift();
    if (!p1.connected || !p2.connected) continue;
    startGameBetween(p1, p2);
  }
}

// ---- AI opponent ("play vs computer") --------------------------------
function createBotPlayer() {
  return {
    id: 'bot-' + Math.random().toString(36).slice(2, 8),
    user: { id: null, username: 'Máy (AI)', avatar: 'preset:bot', wins: 0, losses: 0 },
    connected: true,
    emit: () => {},
  };
}

function createBotAI() {
  return {
    mode: 'hunt',
    queue: [],
    origin: null,
    direction: null,

    chooseShot(shotsReceived) {
      const isFree = ([x, y]) =>
        x >= 0 && x < BOARD_SIZE && y >= 0 && y < BOARD_SIZE && !shotsReceived.has(`${x},${y}`);

      while (this.queue.length) {
        const next = this.queue.shift();
        if (isFree(next)) return next;
      }

      this.mode = 'hunt';
      const candidates = [];
      for (let x = 0; x < BOARD_SIZE; x++) {
        for (let y = 0; y < BOARD_SIZE; y++) {
          if (isFree([x, y])) candidates.push([x, y]);
        }
      }
      return candidates[Math.floor(Math.random() * candidates.length)];
    },

    reportResult(x, y, isHit, sunk) {
      if (sunk) {
        this.mode = 'hunt';
        this.queue = [];
        this.origin = null;
        this.direction = null;
        return;
      }

      if (!isHit) {
        if (this.mode === 'target' && this.direction && this.origin) {
          const [dx, dy] = this.direction;
          const back = [this.origin[0] - dx, this.origin[1] - dy];
          this.direction = [-dx, -dy];
          this.queue = [back];
        }
        return;
      }

      if (this.mode === 'hunt') {
        this.mode = 'target';
        this.origin = [x, y];
        this.direction = null;
        this.queue = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
      } else if (!this.direction && this.origin) {
        this.direction = [x - this.origin[0], y - this.origin[1]];
        const [dx, dy] = this.direction;
        this.queue = [[x + dx, y + dy]];
      } else if (this.direction) {
        const [dx, dy] = this.direction;
        this.queue = [[x + dx, y + dy]];
      }
    },
  };
}

function scheduleBotShot(roomId) {
  const delay = process.env.BOT_DELAY_MS ? Number(process.env.BOT_DELAY_MS) : 1500;
  setTimeout(() => {
    const room = rooms.get(roomId);
    if (!room || !room.isBot || room.turn !== 1) return;
    const humanBoard = room.boards[0];
    if (!humanBoard) return;

    const [x, y] = room.botAI.chooseShot(humanBoard.shotsReceived);
    const result = resolveShot(room, roomId, 1, x, y);
    if (!result) return;
    room.botAI.reportResult(x, y, result.isHit, !!result.sunkShip);

    if (!result.gameOver && rooms.get(roomId) && rooms.get(roomId).turn === 1) {
      scheduleBotShot(roomId);
    }
  }, delay);
}

function registerRematchOffer(matchId, room) {
  if (!room || room.isBot) return;
  const [p1, p2] = room.players;
  if (!p1 || !p2) return;
  const old = rematchOffers.get(matchId);
  if (old && old.timeout) clearTimeout(old.timeout);

  const timeout = setTimeout(() => {
    rematchOffers.delete(matchId);
  }, 5 * 60 * 1000);

  rematchOffers.set(matchId, {
    players: [p1, p2],
    pendingBy: null,
    timeout,
  });
}

function deleteRematchOffer(matchId) {
  const offer = rematchOffers.get(matchId);
  if (!offer) return;
  if (offer.timeout) clearTimeout(offer.timeout);
  rematchOffers.delete(matchId);
}

function clearRematchOffersForSocket(socket, notifyReason = null) {
  for (const [matchId, offer] of rematchOffers.entries()) {
    const idx = offer.players.indexOf(socket);
    if (idx === -1) continue;
    const other = offer.players[1 - idx];
    if (notifyReason && other && other.connected) {
      other.emit('rematch_unavailable', { matchId, message: notifyReason });
    }
    deleteRematchOffer(matchId);
  }
}

function clearTurnTimer(room) {
  if (!room) return;
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  room.turnDeadline = null;
}

function handleTurnTimeout(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  clearTurnTimer(room);

  const shooterIdx = room.turn;
  if (room.isBot && shooterIdx === 1) return;

  const oppBoard = room.boards[1 - shooterIdx];
  if (!oppBoard) return;

  const candidates = [];
  for (let x = 0; x < BOARD_SIZE; x++) {
    for (let y = 0; y < BOARD_SIZE; y++) {
      if (!oppBoard.shotsReceived.has(`${x},${y}`)) {
        candidates.push([x, y]);
      }
    }
  }
  if (!candidates.length) return;

  const [rx, ry] = candidates[Math.floor(Math.random() * candidates.length)];
  const result = resolveShot(room, roomId, shooterIdx, rx, ry, { autoFired: true });
  if (room.isBot && result && !result.gameOver && room.turn === 1) {
    scheduleBotShot(roomId);
  }
}

function startTurnTimer(roomId) {
  const room = rooms.get(roomId);
  if (!room) return null;
  clearTurnTimer(room);

  // Bot executes its own delayed shot; human turns get the 30s countdown.
  if (room.isBot && room.turn === 1) {
    return null;
  }

  room.turnDeadline = Date.now() + TURN_DURATION_MS;
  room.turnTimer = setTimeout(() => handleTurnTimeout(roomId), TURN_DURATION_MS);
  return room.turnDeadline;
}

function cleanupFinishedRoom(roomId, room) {
  clearTurnTimer(room);
  rooms.delete(roomId);
  if (!room) return;
  for (const p of room.players) {
    if (p.roomId === roomId) p.roomId = null;
    if (p.user && p.user.id) notifyFriendsPresence(p.user.id);
  }
}

function resolveShot(room, roomId, shooterIdx, x, y, { autoFired = false } = {}) {
  const oppIdx = 1 - shooterIdx;
  const oppBoard = room.boards[oppIdx];
  if (!oppBoard) return null;

  const key = `${x},${y}`;
  if (oppBoard.shotsReceived.has(key)) return null;
  clearTurnTimer(room);
  oppBoard.shotsReceived.add(key);

  const isHit = oppBoard.cellsRemaining.has(key);
  if (isHit) oppBoard.cellsRemaining.delete(key);

  let sunkShip = null;
  let sunkShipCells = null;
  if (isHit) {
    const ship = oppBoard.ships.find((s) => s.cells.some((c) => c[0] === x && c[1] === y));
    if (ship && ship.cells.every((c) => oppBoard.shotsReceived.has(`${c[0]},${c[1]}`))) {
      sunkShip = ship.name;
      sunkShipCells = ship.cells;
    }
  }

  const gameOver = oppBoard.cellsRemaining.size === 0;

  let nextDeadline = null;
  if (!gameOver) {
    if (!isHit) {
      room.turn = oppIdx;
    }
    nextDeadline = startTurnTimer(roomId);
  }

  room.players.forEach((p, i) => {
    const revealShips = gameOver
      ? (i === shooterIdx ? oppBoard.ships : room.boards[shooterIdx].ships)
      : null;

    p.emit('fire_result', {
      x,
      y,
      isHit,
      sunkShip,
      sunkShipCells,
      gameOver,
      firedBy: i === shooterIdx ? 'you' : 'opponent',
      autoFired,
      revealShips,
      matchId: gameOver ? roomId : null,
      isBot: Boolean(room.isBot),
      turnDeadline: nextDeadline,
      turnDurationMs: TURN_DURATION_MS,
    });
  });

  if (gameOver) {
    const winner = room.players[shooterIdx].user;
    const loser = room.players[oppIdx].user;
    if (winner.id) {
      winner.wins = (winner.wins || 0) + 1;
      db.incrementWins(winner.id).catch((err) => {
        console.error('[DB] Không cập nhật được trận thắng:', err);
      });
    }
    if (loser.id) {
      loser.losses = (loser.losses || 0) + 1;
      db.incrementLosses(loser.id).catch((err) => {
        console.error('[DB] Không cập nhật được trận thua:', err);
      });
    }
    registerRematchOffer(roomId, room);
    cleanupFinishedRoom(roomId, room);
  }

  return { isHit, sunkShip, gameOver };
}

// ---- Socket.IO auth middleware ----
io.use(async (socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  let user = null;
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      const dbUser = await db.getUserById(payload.id);
      if (dbUser) {
        user = {
          id: dbUser.id,
          username: dbUser.username,
          avatar: dbUser.avatar || null,
          wins: dbUser.wins || 0,
          losses: dbUser.losses || 0,
          best2048: dbUser.best_2048 || 0,
          best2048Tile: dbUser.best_2048_tile || 0,
          caroWins: dbUser.caro_wins || 0,
          caroLosses: dbUser.caro_losses || 0,
          chessWins: dbUser.chess_wins || 0,
          chessLosses: dbUser.chess_losses || 0,
          chessDraws: dbUser.chess_draws || 0,
          xiangqiWins: dbUser.xiangqi_wins || 0,
          xiangqiLosses: dbUser.xiangqi_losses || 0,
          xiangqiDraws: dbUser.xiangqi_draws || 0,
          ludoWins: dbUser.ludo_wins || 0,
          ludoLosses: dbUser.ludo_losses || 0,
        };
      }
    } catch (e) {
      // invalid/expired token -> fall through to guest
    }
  }
  socket.user = user || {
    id: null,
    username: 'Khách' + Math.floor(Math.random() * 10000),
    avatar: null,
    wins: 0,
    losses: 0,
    best2048: 0,
    best2048Tile: 0,
    caroWins: 0,
    caroLosses: 0,
    chessWins: 0,
    chessLosses: 0,
    chessDraws: 0,
    xiangqiWins: 0,
    xiangqiLosses: 0,
    xiangqiDraws: 0,
    ludoWins: 0,
    ludoLosses: 0,
  };
  next();
});

solo2048 = attachSolo2048({ publicPlayerInfo, notifyFriendsPresence });
soloSudoku = attachSoloSudoku({ publicPlayerInfo, notifyFriendsPresence });
ludoGame = attachLudo({ publicPlayerInfo, notifyFriendsPresence, db });
caroGame = attachCaro({ publicPlayerInfo, notifyFriendsPresence, db });
chessGame = attachChess({ publicPlayerInfo, notifyFriendsPresence, db });
xiangqiGame = attachXiangqi({ publicPlayerInfo, notifyFriendsPresence, db });

io.on('connection', (socket) => {
  solo2048.registerSocket(socket);
  soloSudoku.registerSocket(socket);
  ludoGame.registerSocket(socket);
  caroGame.registerSocket(socket);
  chessGame.registerSocket(socket);
  xiangqiGame.registerSocket(socket);
  if (socket.user.id) {
    let set = onlineUsers.get(socket.user.id);
    if (!set) {
      set = new Set();
      onlineUsers.set(socket.user.id, set);
    }
    set.add(socket);
    notifyFriendsPresence(socket.user.id);
  }

  socket.emit('welcome', {
    id: socket.user.id,
    username: socket.user.username,
    avatar: socket.user.avatar || null,
    wins: socket.user.wins,
    losses: socket.user.losses,
    best2048: socket.user.best2048 || 0,
    best2048Tile: socket.user.best2048Tile || 0,
    caroWins: socket.user.caroWins || 0,
    caroLosses: socket.user.caroLosses || 0,
    chessWins: socket.user.chessWins || 0,
    chessLosses: socket.user.chessLosses || 0,
    chessDraws: socket.user.chessDraws || 0,
    xiangqiWins: socket.user.xiangqiWins || 0,
    xiangqiLosses: socket.user.xiangqiLosses || 0,
    xiangqiDraws: socket.user.xiangqiDraws || 0,
    ludoWins: socket.user.ludoWins || 0,
    ludoLosses: socket.user.ludoLosses || 0,
    isGuest: !socket.user.id,
  });

  socket.on('join_queue', () => {
    leaveAnyPrivateLobby(socket, { notifyOther: true });
    if (queue.includes(socket)) return;
    queue.push(socket);
    socket.emit('queue_joined');
    tryMatch();
  });

  socket.on('leave_queue', () => {
    queue = queue.filter((s) => s !== socket);
  });

  // ---- Play vs computer ----
  socket.on('play_vs_ai', () => {
    leaveAnyPrivateLobby(socket, { notifyOther: true });
    queue = queue.filter((s) => s !== socket);

    const roomId = makeRoomId();
    const botPlayer = createBotPlayer();
    const botShips = randomShipPlacement();

    rooms.set(roomId, {
      players: [socket, botPlayer],
      boards: [null, { ships: botShips, shotsReceived: new Set(), cellsRemaining: allCells(botShips) }],
      ready: [false, true],
      turn: 0,
      isBot: true,
      botAI: createBotAI(),
    });
    socket.roomId = roomId;

    socket.emit('matched', {
      roomId,
      ships: SHIPS,
      opponent: 'Máy (AI)',
      opponentAvatar: botPlayer.user.avatar,
    });
    notifyFriendsPresence(socket.user.id);
  });

  // ---- Play-with-a-friend private lobby ----
  socket.on('create_room', () => {
    queue = queue.filter((s) => s !== socket);
    leaveAnyPrivateLobby(socket, { notifyOther: true });

    const code = makeRoomCode();
    const lobby = { code, host: socket, guest: null };
    codeRooms.set(code, lobby);
    socket.lobbyCode = code;

    socket.emit('room_created', { code });
    emitRoomState(lobby);
    notifyFriendsPresence(socket.user.id);
  });

  socket.on('cancel_room', () => {
    leaveAnyPrivateLobby(socket, { notifyOther: true });
  });

  socket.on('leave_private_room', () => {
    leaveAnyPrivateLobby(socket, { notifyOther: true });
  });

  socket.on('join_room', ({ code } = {}) => {
    const normalized = String(code || '').trim().toUpperCase();
    const lobby = codeRooms.get(normalized);

    if (!lobby) {
      socket.emit('error_msg', { message: 'Không tìm thấy phòng với mã này.' });
      return;
    }
    if (lobby.host === socket) {
      socket.emit('error_msg', { message: 'Bạn đang là chủ phòng này rồi.' });
      return;
    }
    if (!lobby.host.connected) {
      codeRooms.delete(normalized);
      socket.emit('error_msg', { message: 'Chủ phòng đã rời đi. Thử tạo hoặc vào phòng khác.' });
      return;
    }
    if (lobby.guest && lobby.guest !== socket) {
      socket.emit('error_msg', { message: 'Phòng này đã đủ 2 người chơi.' });
      return;
    }
    if (socket.roomId && rooms.has(socket.roomId)) {
      socket.emit('error_msg', { message: 'Bạn đang ở trong một trận đấu khác.' });
      return;
    }

    queue = queue.filter((s) => s !== socket);
    leaveAnyPrivateLobby(socket, { notifyOther: true });

    lobby.guest = socket;
    socket.lobbyCode = normalized;

    emitRoomState(lobby);
    lobby.host.emit('room_notice', { message: `${socket.user.username} đã vào phòng!` });
    notifyFriendsPresence(socket.user.id);
  });

  socket.on('start_private_room', () => {
    const code = socket.lobbyCode;
    if (!code) return;
    const lobby = codeRooms.get(code);
    if (!lobby || lobby.host !== socket) {
      socket.emit('error_msg', { message: 'Chỉ chủ phòng mới có thể bắt đầu trận đấu.' });
      return;
    }
    if (!lobby.guest || !lobby.guest.connected) {
      socket.emit('error_msg', { message: 'Cần có đối thủ trong phòng để bắt đầu.' });
      return;
    }

    codeRooms.delete(code);
    const host = lobby.host;
    const guest = lobby.guest;
    host.lobbyCode = null;
    guest.lobbyCode = null;

    startGameBetween(host, guest);
  });

  socket.on('kick_guest', () => {
    const code = socket.lobbyCode;
    if (!code) return;
    const lobby = codeRooms.get(code);
    if (!lobby || lobby.host !== socket || !lobby.guest) return;

    const guest = lobby.guest;
    lobby.guest = null;
    guest.lobbyCode = null;
    if (guest.connected) {
      guest.emit('room_closed', { message: 'Chủ phòng đã mời bạn ra khỏi phòng.' });
    }
    emitRoomState(lobby);
    notifyFriendsPresence(guest.user.id);
  });

  socket.on('invite_friend', async ({ friendId, code } = {}) => {
    if (!socket.user.id) {
      socket.emit('error_msg', { message: 'Vui lòng đăng nhập tài khoản để mời bạn bè.' });
      return;
    }

    const normalized = String(code || socket.lobbyCode || '').trim().toUpperCase();
    const lobby = codeRooms.get(normalized);
    if (!lobby || lobby.host !== socket) {
      socket.emit('error_msg', { message: 'Bạn cần tạo phòng riêng trước khi mời bạn bè.' });
      return;
    }
    if (lobby.guest) {
      socket.emit('error_msg', { message: 'Phòng của bạn đã có đối thủ rồi.' });
      return;
    }

    const targetId = Number(friendId);
    if (!Number.isInteger(targetId) || targetId <= 0) return;

    try {
      const okFriend = await db.areFriends(socket.user.id, targetId);
      if (!okFriend) {
        socket.emit('error_msg', { message: 'Chỉ có thể mời những người đã kết bạn.' });
        return;
      }
    } catch (err) {
      console.error('[INVITE] Lỗi kiểm tra bạn bè:', err);
      socket.emit('error_msg', { message: 'Không thể gửi lời mời lúc này.' });
      return;
    }

    const presence = getUserPresence(targetId);
    if (presence === 'offline') {
      socket.emit('error_msg', { message: 'Người bạn này hiện đang ngoại tuyến.' });
      return;
    }
    if (presence === 'in_game') {
      socket.emit('error_msg', { message: 'Người bạn này đang trong một trận đấu.' });
      return;
    }

    emitToUser(targetId, 'room_invite_received', {
      code: lobby.code,
      fromId: socket.user.id,
      fromUsername: socket.user.username,
      fromAvatar: socket.user.avatar || null,
    });
    socket.emit('invite_sent', { friendId: targetId, code: lobby.code });
  });

  socket.on('decline_room_invite', ({ fromId } = {}) => {
    const hostId = Number(fromId);
    if (!Number.isInteger(hostId) || hostId <= 0) return;
    emitToUser(hostId, 'room_notice', {
      message: `${socket.user.username} đã từ chối lời mời vào phòng.`,
    });
  });

  // ---- Ship placement & battle ----
  socket.on('place_ships', ({ roomId, ships }) => {
    const room = rooms.get(roomId);
    if (!room) return;

    if (!validatePlacement(ships)) {
      socket.emit('error_msg', { message: 'Bố trí tàu không hợp lệ. Kiểm tra lại vị trí.' });
      return;
    }

    const idx = room.players.indexOf(socket);
    if (idx === -1) return;

    room.boards[idx] = {
      ships,
      shotsReceived: new Set(),
      cellsRemaining: allCells(ships),
    };
    room.ready[idx] = true;
    socket.emit('placement_ok');

    if (room.ready[0] && room.ready[1]) {
      room.turn = 0;
      const deadline = startTurnTimer(roomId);
      room.players.forEach((p, i) => {
        p.emit('game_start', {
          yourTurn: i === room.turn,
          opponent: room.players[1 - i].user.username,
          opponentAvatar: room.players[1 - i].user.avatar || null,
          turnDeadline: deadline,
          turnDurationMs: TURN_DURATION_MS,
        });
      });
    }
  });

  socket.on('battle_chat', ({ roomId, text } = {}) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const idx = room.players.indexOf(socket);
    if (idx === -1) return;

    const raw = typeof text === 'string' ? text : '';
    const msg = raw.normalize('NFC').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 160);
    if (!msg) return;

    const now = Date.now();
    if (socket.lastChatAt && now - socket.lastChatAt < 600) return;
    socket.lastChatAt = now;

    room.players.forEach((p, i) => {
      if (p.connected) {
        p.emit('battle_chat', {
          from: i === idx ? 'you' : 'opponent',
          username: socket.user.username,
          avatar: socket.user.avatar || null,
          text: msg,
          ts: now,
        });
      }
    });

    if (room.isBot && Math.random() < 0.5) {
      setTimeout(() => {
        const activeRoom = rooms.get(roomId);
        if (!activeRoom || !socket.connected) return;
        const bot = activeRoom.players[1];
        const reply = BOT_CHAT_REPLIES[Math.floor(Math.random() * BOT_CHAT_REPLIES.length)];
        socket.emit('battle_chat', {
          from: 'opponent',
          username: bot.user.username,
          avatar: bot.user.avatar,
          text: reply,
          ts: Date.now(),
        });
      }, 1000);
    }
  });

  socket.on('fire', ({ roomId, x, y }) => {
    const room = rooms.get(roomId);
    if (!room) return;

    const idx = room.players.indexOf(socket);
    if (idx === -1 || room.turn !== idx) return;

    const result = resolveShot(room, roomId, idx, x, y);
    if (!result) return;

    if (room.isBot && !result.gameOver && room.turn === 1) {
      scheduleBotShot(roomId);
    }
  });

  socket.on('surrender', ({ roomId } = {}) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const idx = room.players.indexOf(socket);
    if (idx === -1) return;
    const oppIdx = 1 - idx;

    const winner = room.players[oppIdx].user;
    const loser = room.players[idx].user;
    if (winner && winner.id) {
      winner.wins = (winner.wins || 0) + 1;
      db.incrementWins(winner.id).catch((err) => {
        console.error('[DB] Không cập nhật được trận thắng:', err);
      });
    }
    if (loser && loser.id) {
      loser.losses = (loser.losses || 0) + 1;
      db.incrementLosses(loser.id).catch((err) => {
        console.error('[DB] Không cập nhật được trận thua:', err);
      });
    }

    room.players.forEach((p, i) => {
      const oppBoard = room.boards[1 - i];
      p.emit('game_surrendered', {
        youWon: i === oppIdx,
        surrenderedBy: i === idx ? 'you' : 'opponent',
        revealShips: oppBoard ? oppBoard.ships : [],
        matchId: roomId,
        isBot: Boolean(room.isBot),
      });
    });

    registerRematchOffer(roomId, room);
    cleanupFinishedRoom(roomId, room);
  });

  socket.on('request_rematch', ({ matchId } = {}) => {
    const offer = rematchOffers.get(matchId);
    if (!offer) {
      socket.emit('rematch_unavailable', {
        matchId,
        message: 'Phiên tái đấu đã hết hạn hoặc đối thủ đã rời đi.',
      });
      return;
    }

    const idx = offer.players.indexOf(socket);
    if (idx === -1) return;
    const oppIdx = 1 - idx;
    const opp = offer.players[oppIdx];

    if (!opp || !opp.connected) {
      deleteRematchOffer(matchId);
      socket.emit('rematch_unavailable', {
        matchId,
        message: 'Đối thủ đã thoát hoặc ngoại tuyến.',
      });
      return;
    }

    if (opp.roomId && rooms.has(opp.roomId)) {
      socket.emit('rematch_unavailable', {
        matchId,
        message: `${opp.user.username} đang trong một trận đấu khác.`,
      });
      return;
    }

    if (socket.roomId && rooms.has(socket.roomId)) {
      socket.emit('rematch_unavailable', {
        matchId,
        message: 'Bạn đang ở trong một trận đấu khác.',
      });
      return;
    }

    // If opponent already requested rematch, start immediately!
    if (offer.pendingBy === oppIdx) {
      const [p1, p2] = offer.players;
      deleteRematchOffer(matchId);
      queue = queue.filter((s) => s !== p1 && s !== p2);
      leaveAnyPrivateLobby(p1, { notifyOther: true });
      leaveAnyPrivateLobby(p2, { notifyOther: true });
      p1.emit('rematch_closed', { matchId });
      p2.emit('rematch_closed', { matchId });
      startGameBetween(p1, p2);
      return;
    }

    offer.pendingBy = idx;
    socket.emit('rematch_sent', {
      matchId,
      opponent: opp.user.username,
    });
    opp.emit('rematch_invite', {
      matchId,
      fromUsername: socket.user.username,
      fromAvatar: socket.user.avatar || null,
      fromWins: socket.user.wins || 0,
      fromLosses: socket.user.losses || 0,
    });
  });

  socket.on('respond_rematch', ({ matchId, accept } = {}) => {
    const offer = rematchOffers.get(matchId);
    if (!offer) {
      socket.emit('rematch_closed', { matchId });
      if (accept) {
        socket.emit('error_msg', { message: 'Lời mời chơi lại đã hết hạn.' });
      }
      return;
    }

    const idx = offer.players.indexOf(socket);
    if (idx === -1) return;
    const oppIdx = 1 - idx;
    const opp = offer.players[oppIdx];

    if (!accept) {
      offer.pendingBy = null;
      socket.emit('rematch_closed', { matchId });
      if (opp && opp.connected) {
        opp.emit('rematch_declined', {
          matchId,
          byUsername: socket.user.username,
        });
      }
      return;
    }

    if (!opp || !opp.connected) {
      deleteRematchOffer(matchId);
      socket.emit('rematch_closed', { matchId });
      socket.emit('error_msg', { message: 'Đối thủ đã thoát.' });
      return;
    }

    if ((opp.roomId && rooms.has(opp.roomId)) || (socket.roomId && rooms.has(socket.roomId))) {
      deleteRematchOffer(matchId);
      socket.emit('rematch_closed', { matchId });
      socket.emit('error_msg', { message: 'Không thể vào trận lúc này.' });
      return;
    }

    const [p1, p2] = offer.players;
    deleteRematchOffer(matchId);
    queue = queue.filter((s) => s !== p1 && s !== p2);
    leaveAnyPrivateLobby(p1, { notifyOther: true });
    leaveAnyPrivateLobby(p2, { notifyOther: true });
    p1.emit('rematch_closed', { matchId });
    p2.emit('rematch_closed', { matchId });
    startGameBetween(p1, p2);
  });

  socket.on('leave_game', ({ roomId }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const idx = room.players.indexOf(socket);
    if (idx === -1) return;
    room.players[1 - idx].emit('opponent_left');
    cleanupFinishedRoom(roomId, room);
  });

  socket.on('disconnect', () => {
    queue = queue.filter((s) => s !== socket);
    leaveAnyPrivateLobby(socket, { notifyOther: true });
    clearRematchOffersForSocket(socket, `${socket.user.username} đã thoát.`);

    if (socket.roomId) {
      const rid = socket.roomId;
      const room = rooms.get(rid);
      if (room) {
        const idx = room.players.indexOf(socket);
        if (idx !== -1) {
          room.players[1 - idx].emit('opponent_left');
        }
        cleanupFinishedRoom(rid, room);
      }
    }

    if (socket.user.id) {
      const set = onlineUsers.get(socket.user.id);
      if (set) {
        set.delete(socket);
        if (set.size === 0) onlineUsers.delete(socket.user.id);
      }
      notifyFriendsPresence(socket.user.id);
    }
  });
});

const PORT = process.env.PORT || 3000;

async function start() {
  try {
    await db.init();
    server.listen(PORT, () => {
      console.log(`DrakenGame server running on port ${PORT} (storage: ${db.getStorageMode()})`);
    });
  } catch (err) {
    console.error('[SERVER] Không thể khởi động máy chủ do lỗi kết nối cơ sở dữ liệu:', err);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`[SERVER] Nhận tín hiệu ${signal}, đang đóng máy chủ...`);
  server.close(async () => {
    try {
      await db.close();
    } finally {
      process.exit(0);
    }
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();
