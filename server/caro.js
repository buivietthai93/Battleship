// Real-time 1v1 Cờ Caro (Gomoku 15x15, 5-in-a-row) matchmaking, private rooms & match engine.

const BOARD_SIZE = 15;
const WIN_LENGTH = 5;
const TURN_DURATION_MS = 30000;

function createBoard() {
  return Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
}

function checkWinFromMove(board, r, c, mark) {
  const dirs = [
    [0, 1],  // horizontal
    [1, 0],  // vertical
    [1, 1],  // diag down-right
    [1, -1], // diag down-left
  ];

  for (const [dr, dc] of dirs) {
    const line = [[r, c]];

    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && board[nr][nc] === mark) {
      line.push([nr, nc]);
      nr += dr;
      nc += dc;
    }

    nr = r - dr;
    nc = c - dc;
    while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && board[nr][nc] === mark) {
      line.unshift([nr, nc]);
      nr -= dr;
      nc -= dc;
    }

    if (line.length >= WIN_LENGTH) {
      return line;
    }
  }
  return null;
}

function attachCaro({ publicPlayerInfo, notifyFriendsPresence, db }) {
  const rooms = new Map(); // code -> { code, host: socket, guest: socket | null }
  const matches = new Map(); // matchId -> active match state
  const rematches = new Map(); // matchId -> { players: [s1, s2], firstIdx: number, series: [w1, w2], pendingBy: number | null, timeout }
  let queue = [];

  function makeCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do {
      code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function makeMatchId() {
    return 'caro_' + Math.random().toString(36).slice(2, 10);
  }

  function removeFromQueue(socket) {
    queue = queue.filter((s) => s !== socket);
  }

  function caroPlayerInfo(socket) {
    const base = publicPlayerInfo(socket);
    return {
      ...base,
      caroWins: socket.user.caroWins || 0,
      caroLosses: socket.user.caroLosses || 0,
    };
  }

  function emitRoomState(room) {
    if (room.host && room.host.connected) {
      room.host.emit('caro_room_state', {
        code: room.code,
        isHost: true,
        self: caroPlayerInfo(room.host),
        opponent: room.guest ? caroPlayerInfo(room.guest) : null,
      });
    }
    if (room.guest && room.guest.connected) {
      room.guest.emit('caro_room_state', {
        code: room.code,
        isHost: false,
        self: caroPlayerInfo(room.guest),
        opponent: caroPlayerInfo(room.host),
      });
    }
  }

  function leaveRoom(socket, { notifyOther = true } = {}) {
    const code = socket.caroRoomCode;
    if (!code) return;
    socket.caroRoomCode = null;
    const room = rooms.get(code);
    if (!room) return;

    if (room.host === socket) {
      rooms.delete(code);
      const guest = room.guest;
      room.guest = null;
      if (guest) {
        guest.caroRoomCode = null;
        if (notifyOther && guest.connected) {
          guest.emit('caro_room_closed', { message: 'Chủ phòng đã hủy phòng Cờ Caro.' });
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
        room.host.emit('caro_notice', { message: `${socket.user.username} đã rời phòng Cờ Caro.` });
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
        other.emit('caro_rematch_unavailable', { matchId, message: reason });
      }
      deleteRematch(matchId);
    }
  }

  function clearTurnTimer(match) {
    if (!match) return;
    if (match.turnTimer) {
      clearTimeout(match.turnTimer);
      match.turnTimer = null;
    }
    match.turnDeadline = null;
  }

  function startTurnTimer(matchId) {
    const match = matches.get(matchId);
    if (!match || match.ended) return null;
    clearTurnTimer(match);
    match.turnDeadline = Date.now() + TURN_DURATION_MS;
    match.turnTimer = setTimeout(() => {
      const active = matches.get(matchId);
      if (!active || active.ended) return;
      const loserIdx = active.turnIdx;
      finishMatch(matchId, { winnerIdx: 1 - loserIdx, reason: 'timeout', winLine: null });
    }, TURN_DURATION_MS);
    if (typeof match.turnTimer.unref === 'function') match.turnTimer.unref();
    return match.turnDeadline;
  }

  function registerRematch(matchId, match, nextSeries) {
    const [p1, p2] = match.players;
    if (!p1 || !p2 || !p1.connected || !p2.connected) return;
    deleteRematch(matchId);
    const timeout = setTimeout(() => rematches.delete(matchId), 5 * 60 * 1000);
    if (typeof timeout.unref === 'function') timeout.unref();
    rematches.set(matchId, {
      players: [p1, p2],
      // Swap who goes first (X) on rematch for fairness
      nextFirstIdx: 1 - match.firstIdx,
      series: nextSeries,
      pendingBy: null,
      timeout,
    });
  }

  function finishMatch(matchId, { winnerIdx, reason, winLine }) {
    const match = matches.get(matchId);
    if (!match || match.ended) return;
    match.ended = true;
    clearTurnTimer(match);
    matches.delete(matchId);

    const nextSeries = [...match.series];
    if (winnerIdx === 0 || winnerIdx === 1) {
      nextSeries[winnerIdx] += 1;
      const winner = match.players[winnerIdx].user;
      const loser = match.players[1 - winnerIdx].user;
      if (winner && winner.id) {
        winner.caroWins = (winner.caroWins || 0) + 1;
        if (db && db.incrementCaroWins) {
          db.incrementCaroWins(winner.id).catch((err) => {
            console.error('[CARO] Không cập nhật được trận thắng:', err.message);
          });
        }
      }
      if (loser && loser.id) {
        loser.caroLosses = (loser.caroLosses || 0) + 1;
        if (db && db.incrementCaroLosses) {
          db.incrementCaroLosses(loser.id).catch((err) => {
            console.error('[CARO] Không cập nhật được trận thua:', err.message);
          });
        }
      }
    }

    const canRematch = Boolean(match.players[0].connected && match.players[1].connected);

    match.players.forEach((p, idx) => {
      if (p.caroMatchId === matchId) p.caroMatchId = null;
      const oppIdx = 1 - idx;
      let outcome = 'draw';
      if (winnerIdx === idx) outcome = 'win';
      else if (winnerIdx === oppIdx) outcome = 'lose';

      if (p.connected) {
        p.emit('caro_match_over', {
          matchId,
          outcome,
          reason,
          winLine: winLine || null,
          winnerSymbol: winnerIdx === 0 || winnerIdx === 1 ? match.symbols[winnerIdx] : null,
          movesCount: match.movesCount,
          series: { self: nextSeries[idx], opponent: nextSeries[oppIdx] },
          self: caroPlayerInfo(p),
          opponent: caroPlayerInfo(match.players[oppIdx]),
          canRematch,
        });
      }
      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });

    if (canRematch) {
      registerRematch(matchId, match, nextSeries);
    }
  }

  function startMatch(p1, p2, { firstIdx = null, series = [0, 0] } = {}) {
    removeFromQueue(p1);
    removeFromQueue(p2);
    leaveRoom(p1, { notifyOther: false });
    leaveRoom(p2, { notifyOther: false });

    const starter = firstIdx === 0 || firstIdx === 1 ? firstIdx : Math.random() < 0.5 ? 0 : 1;
    const symbols = starter === 0 ? ['X', 'O'] : ['O', 'X'];
    const matchId = makeMatchId();

    const match = {
      matchId,
      players: [p1, p2],
      symbols,
      firstIdx: starter,
      turnIdx: starter, // X always moves first
      board: createBoard(),
      movesCount: 0,
      series: [...series],
      ended: false,
      turnTimer: null,
      turnDeadline: null,
    };

    matches.set(matchId, match);
    p1.caroMatchId = matchId;
    p2.caroMatchId = matchId;

    const deadline = startTurnTimer(matchId);

    [p1, p2].forEach((p, idx) => {
      const oppIdx = 1 - idx;
      p.emit('caro_match_start', {
        matchId,
        boardSize: BOARD_SIZE,
        yourSymbol: symbols[idx],
        oppSymbol: symbols[oppIdx],
        yourTurn: idx === match.turnIdx,
        turnSymbol: symbols[match.turnIdx],
        turnDeadline: deadline,
        turnDurationMs: TURN_DURATION_MS,
        series: { self: match.series[idx], opponent: match.series[oppIdx] },
        self: caroPlayerInfo(p),
        opponent: caroPlayerInfo(match.players[oppIdx]),
      });
      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });
  }

  function tryMatchQueue() {
    while (queue.length >= 2) {
      const p1 = queue.shift();
      const p2 = queue.shift();
      if (!p1.connected || !p2.connected || p1 === p2) {
        if (p1.connected) queue.unshift(p1);
        else if (p2.connected) queue.unshift(p2);
        continue;
      }
      startMatch(p1, p2);
    }
  }

  function registerSocket(socket) {
    socket.on('caro_join_queue', () => {
      if (socket.caroMatchId && matches.has(socket.caroMatchId)) {
        socket.emit('caro_error', { message: 'Bạn đang trong một ván Cờ Caro.' });
        return;
      }
      leaveRoom(socket, { notifyOther: true });
      if (!queue.includes(socket)) queue.push(socket);
      socket.emit('caro_queue_joined');
      tryMatchQueue();
    });

    socket.on('caro_leave_queue', () => {
      removeFromQueue(socket);
      socket.emit('caro_queue_left');
    });

    socket.on('caro_create_room', () => {
      if (socket.caroMatchId && matches.has(socket.caroMatchId)) {
        socket.emit('caro_error', { message: 'Bạn đang trong một ván Cờ Caro.' });
        return;
      }
      removeFromQueue(socket);
      leaveRoom(socket, { notifyOther: true });

      const code = makeCode();
      const room = { code, host: socket, guest: null };
      rooms.set(code, room);
      socket.caroRoomCode = code;
      emitRoomState(room);
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
    });

    socket.on('caro_join_room', ({ code } = {}) => {
      const normalized = String(code || '').trim().toUpperCase();
      const room = rooms.get(normalized);

      if (!room) {
        socket.emit('caro_error', { message: 'Không tìm thấy phòng Cờ Caro với mã này.' });
        return;
      }
      if (room.host === socket) {
        socket.emit('caro_error', { message: 'Bạn đang là chủ phòng này rồi.' });
        return;
      }
      if (!room.host.connected) {
        rooms.delete(normalized);
        socket.emit('caro_error', { message: 'Chủ phòng đã rời đi.' });
        return;
      }
      if (room.guest && room.guest !== socket) {
        socket.emit('caro_error', { message: 'Phòng Cờ Caro này đã đủ 2 người chơi.' });
        return;
      }
      if (socket.caroMatchId && matches.has(socket.caroMatchId)) {
        socket.emit('caro_error', { message: 'Bạn đang trong một ván Cờ Caro khác.' });
        return;
      }

      removeFromQueue(socket);
      leaveRoom(socket, { notifyOther: true });

      room.guest = socket;
      socket.caroRoomCode = normalized;
      emitRoomState(room);
      room.host.emit('caro_notice', { message: `${socket.user.username} đã vào phòng Cờ Caro!` });
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
    });

    socket.on('caro_kick_guest', () => {
      const code = socket.caroRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket || !room.guest) return;
      const guest = room.guest;
      room.guest = null;
      guest.caroRoomCode = null;
      if (guest.connected) {
        guest.emit('caro_room_closed', { message: 'Chủ phòng đã mời bạn ra khỏi phòng.' });
      }
      emitRoomState(room);
      if (notifyFriendsPresence) notifyFriendsPresence(guest.user.id);
    });

    socket.on('caro_leave_room', () => {
      leaveRoom(socket, { notifyOther: true });
    });

    socket.on('caro_start_room', () => {
      const code = socket.caroRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) {
        socket.emit('caro_error', { message: 'Chỉ chủ phòng mới có thể bắt đầu ván đấu.' });
        return;
      }
      if (!room.guest || !room.guest.connected) {
        socket.emit('caro_error', { message: 'Cần đủ 2 người chơi trong phòng để bắt đầu.' });
        return;
      }
      rooms.delete(code);
      const { host, guest } = room;
      host.caroRoomCode = null;
      guest.caroRoomCode = null;
      startMatch(host, guest);
    });

    socket.on('caro_move', ({ matchId, r, c } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1 || match.turnIdx !== idx) return;

      const row = Number(r);
      const col = Number(c);
      if (!Number.isInteger(row) || !Number.isInteger(col)) return;
      if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return;
      if (match.board[row][col] !== 0) return;

      const mark = idx + 1; // 1 or 2
      const symbol = match.symbols[idx];
      match.board[row][col] = mark;
      match.movesCount += 1;

      const winLine = checkWinFromMove(match.board, row, col, mark);
      const isDraw = !winLine && match.movesCount >= BOARD_SIZE * BOARD_SIZE;

      let nextDeadline = null;
      if (!winLine && !isDraw) {
        match.turnIdx = 1 - idx;
        nextDeadline = startTurnTimer(matchId);
      } else {
        clearTurnTimer(match);
      }

      match.players.forEach((p, i) => {
        if (!p.connected) return;
        p.emit('caro_move_made', {
          matchId,
          r: row,
          c: col,
          symbol,
          by: i === idx ? 'you' : 'opponent',
          movesCount: match.movesCount,
          yourTurn: !winLine && !isDraw && i === match.turnIdx,
          turnSymbol: match.symbols[match.turnIdx],
          turnDeadline: nextDeadline,
          turnDurationMs: TURN_DURATION_MS,
        });
      });

      if (winLine) {
        finishMatch(matchId, { winnerIdx: idx, reason: 'five_in_row', winLine });
      } else if (isDraw) {
        finishMatch(matchId, { winnerIdx: -1, reason: 'draw', winLine: null });
      }
    });

    socket.on('caro_surrender', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      finishMatch(matchId, { winnerIdx: 1 - idx, reason: 'surrender', winLine: null });
    });

    socket.on('caro_chat', ({ matchId, text } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;

      const raw = typeof text === 'string' ? text : '';
      const msg = raw.normalize('NFC').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140);
      if (!msg) return;

      const now = Date.now();
      if (socket.lastCaroChatAt && now - socket.lastCaroChatAt < 500) return;
      socket.lastCaroChatAt = now;

      match.players.forEach((p, i) => {
        if (p.connected) {
          p.emit('caro_chat', {
            matchId,
            from: i === idx ? 'you' : 'opponent',
            username: socket.user.username,
            text: msg,
            ts: now,
          });
        }
      });
    });

    socket.on('caro_request_rematch', ({ matchId } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) {
        socket.emit('caro_rematch_unavailable', {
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
        socket.emit('caro_rematch_unavailable', { matchId, message: 'Đối thủ đã ngoại tuyến.' });
        return;
      }
      if ((opp.caroMatchId && matches.has(opp.caroMatchId)) || (socket.caroMatchId && matches.has(socket.caroMatchId))) {
        socket.emit('caro_rematch_unavailable', { matchId, message: 'Không thể tái đấu lúc này.' });
        return;
      }

      if (offer.pendingBy === oppIdx) {
        const [p1, p2] = offer.players;
        const { nextFirstIdx, series } = offer;
        deleteRematch(matchId);
        startMatch(p1, p2, { firstIdx: nextFirstIdx, series });
        return;
      }

      offer.pendingBy = idx;
      socket.emit('caro_rematch_waiting', { matchId, opponent: opp.user.username });
      opp.emit('caro_rematch_invite', { matchId, fromUsername: socket.user.username });
    });

    socket.on('caro_respond_rematch', ({ matchId, accept } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) return;
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const opp = offer.players[1 - idx];

      if (!accept) {
        offer.pendingBy = null;
        if (opp && opp.connected) {
          opp.emit('caro_rematch_declined', { matchId, byUsername: socket.user.username });
        }
        return;
      }

      if (!opp || !opp.connected) {
        deleteRematch(matchId);
        socket.emit('caro_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }

      const [p1, p2] = offer.players;
      const { nextFirstIdx, series } = offer;
      deleteRematch(matchId);
      startMatch(p1, p2, { firstIdx: nextFirstIdx, series });
    });

    socket.on('disconnect', () => {
      removeFromQueue(socket);
      leaveRoom(socket, { notifyOther: true });
      clearRematchesForSocket(socket, `${socket.user.username} đã thoát.`);

      if (socket.caroMatchId) {
        const mid = socket.caroMatchId;
        const match = matches.get(mid);
        if (match && !match.ended) {
          const idx = match.players.indexOf(socket);
          if (idx !== -1) {
            finishMatch(mid, { winnerIdx: 1 - idx, reason: 'opponent_left', winLine: null });
          }
        }
      }
    });
  }

  function isInGame(socket) {
    return Boolean(socket.caroMatchId && matches.has(socket.caroMatchId));
  }

  function isInRoom(socket) {
    return Boolean(socket.caroRoomCode && rooms.has(socket.caroRoomCode));
  }

  return {
    registerSocket,
    isInGame,
    isInRoom,
  };
}

module.exports = { attachCaro, BOARD_SIZE, WIN_LENGTH, TURN_DURATION_MS, checkWinFromMove };
