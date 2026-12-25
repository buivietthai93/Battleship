// Real-time 1v1 Solo 2048 matchmaking, private rooms, and match orchestration.
// Modes:
// - 'timed_60s': 1-minute score race (highest score when timer hits 0 wins)
// - 'race_2048': Fastest to reach tile 2048 wins immediately

const VALID_MODES = new Set(['timed_60s', 'race_2048']);
const TIMED_DURATION_MS = 60000;
const COUNTDOWN_MS = 3000;

function normalizeMode(raw) {
  return VALID_MODES.has(raw) ? raw : 'timed_60s';
}

function generateInitialBoard() {
  const board = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  const positions = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) positions.push([r, c]);
  }
  for (let k = 0; k < 2; k++) {
    const idx = Math.floor(Math.random() * positions.length);
    const [r, c] = positions.splice(idx, 1)[0];
    board[r][c] = Math.random() < 0.9 ? 2 : 4;
  }
  return board;
}

function sanitizeBoard(raw) {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const out = [];
  for (let r = 0; r < 4; r++) {
    if (!Array.isArray(raw[r]) || raw[r].length !== 4) return null;
    const row = [];
    for (let c = 0; c < 4; c++) {
      const v = Math.floor(Number(raw[r][c]) || 0);
      if (v === 0 || (v >= 2 && v <= 131072 && (v & (v - 1)) === 0)) {
        row.push(v);
      } else {
        row.push(0);
      }
    }
    out.push(row);
  }
  return out;
}

function maxTileOnBoard(board) {
  let m = 0;
  if (!board) return 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (board[r][c] > m) m = board[r][c];
    }
  }
  return m;
}

function attachSolo2048({ publicPlayerInfo, notifyFriendsPresence }) {
  const rooms = new Map(); // code -> { code, mode, host: socket, guest: socket | null }
  const matches = new Map(); // matchId -> active match state
  const rematches = new Map(); // matchId -> { players: [s1, s2], mode, pendingBy: number | null, timeout }
  const queues = {
    timed_60s: [],
    race_2048: [],
  };

  function makeCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do {
      code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function makeMatchId() {
    return 's2048_' + Math.random().toString(36).slice(2, 10);
  }

  function removeFromQueues(socket) {
    queues.timed_60s = queues.timed_60s.filter((s) => s !== socket);
    queues.race_2048 = queues.race_2048.filter((s) => s !== socket);
  }

  function emitRoomState(room) {
    if (room.host && room.host.connected) {
      room.host.emit('s2048_room_state', {
        code: room.code,
        mode: room.mode,
        isHost: true,
        self: publicPlayerInfo(room.host),
        opponent: room.guest ? publicPlayerInfo(room.guest) : null,
      });
    }
    if (room.guest && room.guest.connected) {
      room.guest.emit('s2048_room_state', {
        code: room.code,
        mode: room.mode,
        isHost: false,
        self: publicPlayerInfo(room.guest),
        opponent: publicPlayerInfo(room.host),
      });
    }
  }

  function leaveRoom(socket, { notifyOther = true } = {}) {
    const code = socket.s2048RoomCode;
    if (!code) return;
    socket.s2048RoomCode = null;
    const room = rooms.get(code);
    if (!room) return;

    if (room.host === socket) {
      rooms.delete(code);
      const guest = room.guest;
      room.guest = null;
      if (guest) {
        guest.s2048RoomCode = null;
        if (notifyOther && guest.connected) {
          guest.emit('s2048_room_closed', { message: 'Chủ phòng đã hủy phòng Solo 2048.' });
        }
        if (notifyFriendsPresence) notifyFriendsPresence(guest.user.id);
      }
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
      return;
    }

    if (room.guest === socket) {
      room.guest = null;
      emitRoomState(room);
      if (notifyOther && room.host && room.host.connected) {
        room.host.emit('s2048_notice', { message: `${socket.user.username} đã rời phòng Solo 2048.` });
      }
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
    }
  }

  function deleteRematch(matchId) {
    const r = rematches.get(matchId);
    if (!r) return;
    if (r.timeout) clearTimeout(r.timeout);
    rematches.delete(matchId);
  }

  function clearRematchesForSocket(socket, reason = null) {
    for (const [matchId, offer] of rematches.entries()) {
      const idx = offer.players.indexOf(socket);
      if (idx === -1) continue;
      const other = offer.players[1 - idx];
      if (reason && other && other.connected) {
        other.emit('s2048_rematch_unavailable', { matchId, message: reason });
      }
      deleteRematch(matchId);
    }
  }

  function registerRematch(matchId, match) {
    const [p1, p2] = match.players;
    if (!p1 || !p2 || !p1.connected || !p2.connected) return;
    deleteRematch(matchId);
    const timeout = setTimeout(() => rematches.delete(matchId), 5 * 60 * 1000);
    rematches.set(matchId, {
      players: [p1, p2],
      mode: match.mode,
      pendingBy: null,
      timeout,
    });
  }

  function finishMatch(matchId, { winnerIdx, reason }) {
    const match = matches.get(matchId);
    if (!match || match.ended) return;
    match.ended = true;
    if (match.timer) {
      clearTimeout(match.timer);
      match.timer = null;
    }
    matches.delete(matchId);

    const elapsedMs = Math.max(0, Date.now() - match.startAt);
    const states = match.states;

    match.players.forEach((p, idx) => {
      if (p.s2048MatchId === matchId) p.s2048MatchId = null;
      const oppIdx = 1 - idx;
      let outcome = 'draw';
      if (winnerIdx === idx) outcome = 'win';
      else if (winnerIdx === oppIdx) outcome = 'lose';

      if (p.connected) {
        p.emit('s2048_match_over', {
          matchId,
          mode: match.mode,
          outcome,
          reason,
          elapsedMs,
          self: {
            username: p.user.username,
            avatar: p.user.avatar || null,
            score: states[idx].score,
            maxTile: states[idx].maxTile,
            moves: states[idx].moves,
            gameOver: states[idx].gameOver,
          },
          opponent: {
            username: match.players[oppIdx].user.username,
            avatar: match.players[oppIdx].user.avatar || null,
            score: states[oppIdx].score,
            maxTile: states[oppIdx].maxTile,
            moves: states[oppIdx].moves,
            gameOver: states[oppIdx].gameOver,
          },
          canRematch: Boolean(match.players[0].connected && match.players[1].connected),
        });
      }
      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });

    registerRematch(matchId, match);
  }

  function determineTimedWinner(states) {
    if (states[0].score > states[1].score) return 0;
    if (states[1].score > states[0].score) return 1;
    if (states[0].maxTile > states[1].maxTile) return 0;
    if (states[1].maxTile > states[0].maxTile) return 1;
    return -1; // draw
  }

  function determineRaceFallbackWinner(states) {
    if (states[0].maxTile > states[1].maxTile) return 0;
    if (states[1].maxTile > states[0].maxTile) return 1;
    if (states[0].score > states[1].score) return 0;
    if (states[1].score > states[0].score) return 1;
    return -1;
  }

  function startMatch(p1, p2, mode) {
    const cleanMode = normalizeMode(mode);
    removeFromQueues(p1);
    removeFromQueues(p2);
    leaveRoom(p1, { notifyOther: false });
    leaveRoom(p2, { notifyOther: false });

    const matchId = makeMatchId();
    const initialBoard = generateInitialBoard();
    const initialMax = maxTileOnBoard(initialBoard);
    const startAt = Date.now() + COUNTDOWN_MS;
    const durationMs = cleanMode === 'timed_60s' ? TIMED_DURATION_MS : null;

    const match = {
      matchId,
      mode: cleanMode,
      players: [p1, p2],
      states: [
        { score: 0, maxTile: initialMax, moves: 0, gameOver: false, board: initialBoard },
        { score: 0, maxTile: initialMax, moves: 0, gameOver: false, board: initialBoard },
      ],
      startAt,
      durationMs,
      ended: false,
      timer: null,
    };

    if (cleanMode === 'timed_60s') {
      match.timer = setTimeout(() => {
        const active = matches.get(matchId);
        if (!active || active.ended) return;
        const winnerIdx = determineTimedWinner(active.states);
        finishMatch(matchId, { winnerIdx, reason: 'time_up' });
      }, COUNTDOWN_MS + TIMED_DURATION_MS);
    }

    matches.set(matchId, match);
    p1.s2048MatchId = matchId;
    p2.s2048MatchId = matchId;

    [p1, p2].forEach((p, idx) => {
      const opp = idx === 0 ? p2 : p1;
      p.emit('s2048_match_start', {
        matchId,
        mode: cleanMode,
        initialBoard,
        countdownMs: COUNTDOWN_MS,
        durationMs,
        self: publicPlayerInfo(p),
        opponent: publicPlayerInfo(opp),
      });
      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });
  }

  function tryMatchQueue(mode) {
    const q = queues[mode];
    if (!q) return;
    while (q.length >= 2) {
      const p1 = q.shift();
      const p2 = q.shift();
      if (!p1.connected || !p2.connected || p1 === p2) {
        if (p1.connected) q.unshift(p1);
        else if (p2.connected) q.unshift(p2);
        continue;
      }
      startMatch(p1, p2, mode);
    }
  }

  function registerSocket(socket) {
    socket.on('s2048_create_room', ({ mode } = {}) => {
      if (socket.s2048MatchId && matches.has(socket.s2048MatchId)) {
        socket.emit('s2048_error', { message: 'Bạn đang ở trong một trận Solo 2048.' });
        return;
      }
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      const cleanMode = normalizeMode(mode);
      const code = makeCode();
      const room = { code, mode: cleanMode, host: socket, guest: null };
      rooms.set(code, room);
      socket.s2048RoomCode = code;

      emitRoomState(room);
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
    });

    socket.on('s2048_set_mode', ({ mode } = {}) => {
      const code = socket.s2048RoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) {
        socket.emit('s2048_error', { message: 'Chỉ chủ phòng mới có thể đổi chế độ.' });
        return;
      }
      room.mode = normalizeMode(mode);
      emitRoomState(room);
    });

    socket.on('s2048_join_room', ({ code } = {}) => {
      const normalized = String(code || '').trim().toUpperCase();
      const room = rooms.get(normalized);

      if (!room) {
        socket.emit('s2048_error', { message: 'Không tìm thấy phòng Solo 2048 với mã này.' });
        return;
      }
      if (room.host === socket) {
        socket.emit('s2048_error', { message: 'Bạn đang là chủ phòng này rồi.' });
        return;
      }
      if (!room.host.connected) {
        rooms.delete(normalized);
        socket.emit('s2048_error', { message: 'Chủ phòng đã rời đi.' });
        return;
      }
      if (room.guest && room.guest !== socket) {
        socket.emit('s2048_error', { message: 'Phòng này đã đủ 2 người chơi.' });
        return;
      }
      if (socket.s2048MatchId && matches.has(socket.s2048MatchId)) {
        socket.emit('s2048_error', { message: 'Bạn đang trong một trận Solo 2048 khác.' });
        return;
      }

      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      room.guest = socket;
      socket.s2048RoomCode = normalized;
      emitRoomState(room);
      room.host.emit('s2048_notice', { message: `${socket.user.username} đã vào phòng Solo 2048!` });
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
    });

    socket.on('s2048_kick_guest', () => {
      const code = socket.s2048RoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket || !room.guest) return;
      const guest = room.guest;
      room.guest = null;
      guest.s2048RoomCode = null;
      if (guest.connected) {
        guest.emit('s2048_room_closed', { message: 'Chủ phòng đã mời bạn ra khỏi phòng.' });
      }
      emitRoomState(room);
      if (notifyFriendsPresence) notifyFriendsPresence(guest.user.id);
    });

    socket.on('s2048_leave_room', () => {
      leaveRoom(socket, { notifyOther: true });
    });

    socket.on('s2048_start_room', () => {
      const code = socket.s2048RoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) {
        socket.emit('s2048_error', { message: 'Chỉ chủ phòng mới có thể bắt đầu trận đấu.' });
        return;
      }
      if (!room.guest || !room.guest.connected) {
        socket.emit('s2048_error', { message: 'Cần đủ 2 người chơi trong phòng để bắt đầu.' });
        return;
      }

      rooms.delete(code);
      const { host, guest, mode } = room;
      host.s2048RoomCode = null;
      guest.s2048RoomCode = null;
      startMatch(host, guest, mode);
    });

    socket.on('s2048_join_queue', ({ mode } = {}) => {
      if (socket.s2048MatchId && matches.has(socket.s2048MatchId)) {
        socket.emit('s2048_error', { message: 'Bạn đang trong một trận Solo 2048.' });
        return;
      }
      leaveRoom(socket, { notifyOther: true });
      removeFromQueues(socket);
      const cleanMode = normalizeMode(mode);
      queues[cleanMode].push(socket);
      socket.emit('s2048_queue_joined', { mode: cleanMode });
      tryMatchQueue(cleanMode);
    });

    socket.on('s2048_leave_queue', () => {
      removeFromQueues(socket);
      socket.emit('s2048_queue_left');
    });

    socket.on('s2048_progress', ({ matchId, score, maxTile, moves, board, gameOver } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;

      const cleanBoard = sanitizeBoard(board);
      const safeScore = Math.max(0, Math.min(4000000, Math.floor(Number(score) || 0)));
      const boardMax = cleanBoard ? maxTileOnBoard(cleanBoard) : 0;
      const safeTile = Math.max(boardMax, Math.min(131072, Math.floor(Number(maxTile) || 0)));
      const safeMoves = Math.max(0, Math.min(100000, Math.floor(Number(moves) || 0)));
      const isOver = Boolean(gameOver);

      const st = match.states[idx];
      st.score = Math.max(st.score, safeScore);
      st.maxTile = Math.max(st.maxTile, safeTile);
      st.moves = Math.max(st.moves, safeMoves);
      if (cleanBoard) st.board = cleanBoard;
      if (isOver) st.gameOver = true;

      const opp = match.players[1 - idx];
      if (opp && opp.connected) {
        opp.emit('s2048_opponent_update', {
          matchId,
          score: st.score,
          maxTile: st.maxTile,
          moves: st.moves,
          board: st.board,
          gameOver: st.gameOver,
        });
      }

      // Mode 1: Race to 2048 -> immediate win on reaching 2048
      if (match.mode === 'race_2048' && st.maxTile >= 2048) {
        finishMatch(matchId, { winnerIdx: idx, reason: 'reached_2048' });
        return;
      }

      // If both players ran out of moves, finish immediately
      if (match.states[0].gameOver && match.states[1].gameOver) {
        const winnerIdx =
          match.mode === 'race_2048'
            ? determineRaceFallbackWinner(match.states)
            : determineTimedWinner(match.states);
        finishMatch(matchId, { winnerIdx, reason: 'both_gameover' });
      }
    });

    socket.on('s2048_surrender', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      finishMatch(matchId, { winnerIdx: 1 - idx, reason: 'surrender' });
    });

    socket.on('s2048_request_rematch', ({ matchId } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) {
        socket.emit('s2048_rematch_unavailable', {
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
        deleteRematch(matchId);
        socket.emit('s2048_rematch_unavailable', { matchId, message: 'Đối thủ đã ngoại tuyến.' });
        return;
      }
      if ((opp.s2048MatchId && matches.has(opp.s2048MatchId)) || (socket.s2048MatchId && matches.has(socket.s2048MatchId))) {
        socket.emit('s2048_rematch_unavailable', { matchId, message: 'Không thể tái đấu lúc này.' });
        return;
      }

      if (offer.pendingBy === oppIdx) {
        const [p1, p2] = offer.players;
        const mode = offer.mode;
        deleteRematch(matchId);
        startMatch(p1, p2, mode);
        return;
      }

      offer.pendingBy = idx;
      socket.emit('s2048_rematch_waiting', { matchId, opponent: opp.user.username });
      opp.emit('s2048_rematch_invite', {
        matchId,
        mode: offer.mode,
        fromUsername: socket.user.username,
      });
    });

    socket.on('s2048_respond_rematch', ({ matchId, accept } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) return;
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const opp = offer.players[1 - idx];

      if (!accept) {
        offer.pendingBy = null;
        if (opp && opp.connected) {
          opp.emit('s2048_rematch_declined', { matchId, byUsername: socket.user.username });
        }
        return;
      }

      if (!opp || !opp.connected) {
        deleteRematch(matchId);
        socket.emit('s2048_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }

      const [p1, p2] = offer.players;
      const mode = offer.mode;
      deleteRematch(matchId);
      startMatch(p1, p2, mode);
    });

    socket.on('disconnect', () => {
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });
      clearRematchesForSocket(socket, `${socket.user.username} đã thoát.`);

      if (socket.s2048MatchId) {
        const mid = socket.s2048MatchId;
        const match = matches.get(mid);
        if (match && !match.ended) {
          const idx = match.players.indexOf(socket);
          if (idx !== -1) {
            finishMatch(mid, { winnerIdx: 1 - idx, reason: 'opponent_left' });
          }
        }
      }
    });
  }

  function isInGame(socket) {
    return Boolean(socket.s2048MatchId && matches.has(socket.s2048MatchId));
  }

  function isInRoom(socket) {
    return Boolean(socket.s2048RoomCode && rooms.has(socket.s2048RoomCode));
  }

  return {
    registerSocket,
    isInGame,
    isInRoom,
  };
}

module.exports = { attachSolo2048, TIMED_DURATION_MS, COUNTDOWN_MS };
