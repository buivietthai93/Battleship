'use strict';

// Real-time 1v1 & AI Xiangqi (Cờ Tướng) matchmaking, private rooms, clocks,
// draw offers, AI undo, reconnect recovery & rematch.

const crypto = require('crypto');
const {
  createInitialState,
  makeMove,
  evaluateGameStatus,
  serializeLegalMoves,
  findGeneral,
  chooseAIMove,
  cloneBoard,
} = require('./xiangqiEngine');

const VALID_TIME_MINUTES = new Set([10, 15, 20]);
const DEFAULT_AI_DELAY_MS = 420;
const DEFAULT_PVP_DC_GRACE_MS = 90 * 1000;
const DEFAULT_AI_DC_GRACE_MS = 5 * 60 * 1000;

function normalizeMinutes(raw) {
  const n = Number(raw);
  return VALID_TIME_MINUTES.has(n) ? n : 10;
}

function safeTimeout(fn, ms) {
  const t = setTimeout(fn, ms);
  if (t && typeof t.unref === 'function') t.unref();
  return t;
}

function cloneGameState(game) {
  return {
    board: cloneBoard(game.board),
    turn: game.turn,
    halfMoveClock: game.halfMoveClock,
    fullMoveNumber: game.fullMoveNumber,
    history: game.history.map((m) => ({
      ...m,
      from: m.from.slice(),
      to: m.to.slice(),
    })),
    captured: {
      r: game.captured.r.slice(),
      b: game.captured.b.slice(),
    },
    positionCounts: { ...(game.positionCounts || {}) },
  };
}

function attachXiangqi({ publicPlayerInfo, notifyFriendsPresence, db, timings = {} }) {
  const T_AI_DELAY = timings.aiDelayMs ?? (process.env.XIANGQI_BOT_DELAY_MS ? Number(process.env.XIANGQI_BOT_DELAY_MS) : DEFAULT_AI_DELAY_MS);
  const T_PVP_DC_GRACE = timings.pvpDisconnectGraceMs ?? DEFAULT_PVP_DC_GRACE_MS;
  const T_AI_DC_GRACE = timings.aiDisconnectGraceMs ?? DEFAULT_AI_DC_GRACE_MS;

  const rooms = new Map(); // code -> { code, minutes, host: socket, guest: socket | null }
  const matches = new Map(); // matchId -> active match
  const rematches = new Map(); // matchId -> { players: [s1, s2], nextRedIdx, minutes, series, pendingBy, timeout }
  const queues = new Map(); // minutes -> socket[]

  for (const m of VALID_TIME_MINUTES) queues.set(m, []);

  function makeCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do {
      code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function makeMatchId() {
    return 'xq_' + Math.random().toString(36).slice(2, 10);
  }

  function makeReconnectToken() {
    return crypto.randomBytes(12).toString('hex');
  }

  function removeFromQueues(socket) {
    for (const [m, arr] of queues.entries()) {
      queues.set(m, arr.filter((s) => s !== socket));
    }
  }

  function playerInfo(socket) {
    if (!socket || socket.isBot) {
      return {
        id: null,
        username: socket && socket.user ? socket.user.username : 'Máy AI',
        avatar: 'preset:bot',
        xiangqiWins: 0,
        xiangqiLosses: 0,
        xiangqiDraws: 0,
        isGuest: true,
        isBot: true,
      };
    }
    const base = publicPlayerInfo(socket);
    return {
      ...base,
      xiangqiWins: socket.user.xiangqiWins || 0,
      xiangqiLosses: socket.user.xiangqiLosses || 0,
      xiangqiDraws: socket.user.xiangqiDraws || 0,
      isBot: false,
    };
  }

  function emitRoomState(room) {
    if (room.host && room.host.connected) {
      room.host.emit('xiangqi_room_state', {
        code: room.code,
        minutes: room.minutes,
        isHost: true,
        self: playerInfo(room.host),
        opponent: room.guest ? playerInfo(room.guest) : null,
      });
    }
    if (room.guest && room.guest.connected) {
      room.guest.emit('xiangqi_room_state', {
        code: room.code,
        minutes: room.minutes,
        isHost: false,
        self: playerInfo(room.guest),
        opponent: playerInfo(room.host),
      });
    }
  }

  function leaveRoom(socket, { notifyOther = true } = {}) {
    const code = socket.xiangqiRoomCode;
    if (!code) return;
    socket.xiangqiRoomCode = null;
    const room = rooms.get(code);
    if (!room) return;

    if (room.host === socket) {
      rooms.delete(code);
      const guest = room.guest;
      room.guest = null;
      if (guest) {
        guest.xiangqiRoomCode = null;
        if (notifyOther && guest.connected) {
          guest.emit('xiangqi_room_closed', { message: 'Chủ phòng đã hủy phòng Cờ Tướng.' });
        }
        if (notifyFriendsPresence && guest.user && guest.user.id) notifyFriendsPresence(guest.user.id);
      }
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
      return;
    }

    if (room.guest === socket) {
      room.guest = null;
      emitRoomState(room);
      if (notifyOther && room.host && room.host.connected) {
        room.host.emit('xiangqi_notice', { message: `${socket.user.username} đã rời phòng Cờ Tướng.` });
      }
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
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
        other.emit('xiangqi_rematch_unavailable', { matchId, message: reason });
      }
      deleteRematch(matchId);
    }
  }

  function clearClockTimer(match) {
    if (!match) return;
    if (match.clockTimer) {
      clearTimeout(match.clockTimer);
      match.clockTimer = null;
    }
  }

  function clearAiTimer(match) {
    if (!match) return;
    if (match.aiTimer) {
      clearTimeout(match.aiTimer);
      match.aiTimer = null;
    }
  }

  function clearDisconnectTimers(match) {
    if (!match || !match.dcTimers) return;
    for (let i = 0; i < match.dcTimers.length; i++) {
      if (match.dcTimers[i]) {
        clearTimeout(match.dcTimers[i]);
        match.dcTimers[i] = null;
      }
    }
  }

  function getLiveClocks(match) {
    const clocks = { r: match.clocks.r, b: match.clocks.b };
    if (!match.ended && match.turnStartedAt && !match.isBot) {
      const elapsed = Math.max(0, Date.now() - match.turnStartedAt);
      const activeColor = match.game.turn;
      clocks[activeColor] = Math.max(0, clocks[activeColor] - elapsed);
    }
    return clocks;
  }

  function scheduleFlagTimer(matchId) {
    const match = matches.get(matchId);
    if (!match || match.ended || match.isBot) return;
    clearClockTimer(match);
    const activeColor = match.game.turn;
    const remMs = Math.max(50, match.clocks[activeColor]);
    match.turnStartedAt = Date.now();
    match.clockTimer = safeTimeout(() => {
      const active = matches.get(matchId);
      if (!active || active.ended) return;
      active.clocks[active.game.turn] = 0;
      const winnerColor = active.game.turn === 'r' ? 'b' : 'r';
      finishMatch(matchId, { winnerColor, reason: 'timeout' });
    }, remMs);
  }

  function buildStatePayloadForPlayer(match, idx, lastMove = null, extra = {}) {
    const color = match.colors[idx];
    const oppIdx = 1 - idx;
    const status = evaluateGameStatus(match.game);
    const isMyTurn = !match.ended && match.game.turn === color;
    const checkGeneral = status.inCheck ? findGeneral(match.game.board, match.game.turn) : null;

    return {
      matchId: match.matchId,
      reconnectToken: match.reconnectTokens[idx],
      isBot: Boolean(match.isBot),
      aiDifficulty: match.aiDifficulty || null,
      minutes: match.minutes,
      yourColor: color,
      oppColor: match.colors[oppIdx],
      turn: match.game.turn,
      yourTurn: isMyTurn,
      board: match.game.board,
      legalMoves: isMyTurn ? serializeLegalMoves(status.legalMoves) : {},
      inCheck: status.inCheck,
      checkGeneral,
      lastMove: lastMove || (match.game.history.length ? match.game.history[match.game.history.length - 1] : null),
      history: match.game.history,
      captured: match.game.captured,
      clocks: getLiveClocks(match),
      turnStartedAt: match.turnStartedAt,
      canUndo: Boolean(match.isBot && !match.ended && match.undoStack && match.undoStack.length > 0),
      opponentOnline: match.isBot ? true : Boolean(match.players[oppIdx] && match.players[oppIdx].connected && !match.disconnectedAt[oppIdx]),
      series: { self: match.series[idx], opponent: match.series[oppIdx] },
      self: playerInfo(match.players[idx]),
      opponent: playerInfo(match.players[oppIdx]),
      ...extra,
    };
  }

  function finishMatch(matchId, { winnerColor, reason }) {
    const match = matches.get(matchId);
    if (!match || match.ended) return;
    if (reason !== 'timeout') {
      match.clocks = getLiveClocks(match);
    }
    match.ended = true;
    match.turnStartedAt = null;
    clearClockTimer(match);
    clearAiTimer(match);
    clearDisconnectTimers(match);
    matches.delete(matchId);

    const winnerIdx = winnerColor ? match.colors.indexOf(winnerColor) : -1;
    const nextSeries = [...match.series];

    if (!match.isBot) {
      if (winnerIdx === 0 || winnerIdx === 1) {
        nextSeries[winnerIdx] += 1;
        const winner = match.players[winnerIdx].user;
        const loser = match.players[1 - winnerIdx].user;
        if (winner && winner.id) {
          winner.xiangqiWins = (winner.xiangqiWins || 0) + 1;
          if (db && db.incrementXiangqiWins) {
            db.incrementXiangqiWins(winner.id).catch((e) => console.error('[XIANGQI] DB err:', e.message));
          }
        }
        if (loser && loser.id) {
          loser.xiangqiLosses = (loser.xiangqiLosses || 0) + 1;
          if (db && db.incrementXiangqiLosses) {
            db.incrementXiangqiLosses(loser.id).catch((e) => console.error('[XIANGQI] DB err:', e.message));
          }
        }
      } else {
        for (const p of match.players) {
          if (p.user && p.user.id) {
            p.user.xiangqiDraws = (p.user.xiangqiDraws || 0) + 1;
            if (db && db.incrementXiangqiDraws) {
              db.incrementXiangqiDraws(p.user.id).catch((e) => console.error('[XIANGQI] DB err:', e.message));
            }
          }
        }
      }
    } else if (winnerIdx === 0 || winnerIdx === 1) {
      nextSeries[winnerIdx] += 1;
    }

    const canRematch = match.isBot
      ? Boolean(match.players[0] && match.players[0].connected)
      : Boolean(match.players[0].connected && match.players[1].connected);

    match.players.forEach((p, idx) => {
      if (p.xiangqiMatchId === matchId) p.xiangqiMatchId = null;
      if (p.isBot || !p.connected) return;
      const oppIdx = 1 - idx;
      let outcome = 'draw';
      if (winnerIdx === idx) outcome = 'win';
      else if (winnerIdx === oppIdx) outcome = 'lose';

      p.emit('xiangqi_match_over', {
        matchId,
        isBot: Boolean(match.isBot),
        outcome,
        reason,
        winnerColor: winnerColor || null,
        clocks: match.clocks,
        series: { self: nextSeries[idx], opponent: nextSeries[oppIdx] },
        self: playerInfo(p),
        opponent: playerInfo(match.players[oppIdx]),
        canRematch,
      });

      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });

    if (!match.isBot && canRematch) {
      deleteRematch(matchId);
      const timeout = safeTimeout(() => rematches.delete(matchId), 5 * 60 * 1000);
      rematches.set(matchId, {
        players: match.players,
        nextRedIdx: 1 - match.redIdx,
        minutes: match.minutes,
        series: nextSeries,
        pendingBy: null,
        timeout,
      });
    }
  }

  function startMatch(p1, p2, { minutes = 10, redIdx = null, series = [0, 0], isBot = false, aiDifficulty = 'medium' } = {}) {
    removeFromQueues(p1);
    if (!isBot) removeFromQueues(p2);
    leaveRoom(p1, { notifyOther: false });
    if (!isBot) leaveRoom(p2, { notifyOther: false });

    const cleanMins = normalizeMinutes(minutes);
    const rIdx = redIdx === 0 || redIdx === 1 ? redIdx : (isBot ? 0 : (Math.random() < 0.5 ? 0 : 1));
    const colors = rIdx === 0 ? ['r', 'b'] : ['b', 'r'];
    const matchId = makeMatchId();
    const initialMs = cleanMins * 60 * 1000;

    const match = {
      matchId,
      isBot,
      aiDifficulty,
      minutes: cleanMins,
      players: [p1, p2],
      playerUserIds: [p1.user ? p1.user.id : null, p2.user ? p2.user.id : null],
      reconnectTokens: [makeReconnectToken(), isBot ? null : makeReconnectToken()],
      disconnectedAt: [null, null],
      dcTimers: [null, null],
      colors,
      redIdx: rIdx,
      game: createInitialState(),
      undoStack: [],
      clocks: { r: initialMs, b: initialMs },
      turnStartedAt: Date.now(),
      clockTimer: null,
      aiTimer: null,
      series: [...series],
      drawOfferBy: null,
      ended: false,
    };

    matches.set(matchId, match);
    p1.xiangqiMatchId = matchId;
    if (!isBot) p2.xiangqiMatchId = matchId;

    if (!isBot) {
      scheduleFlagTimer(matchId);
    }

    match.players.forEach((p, idx) => {
      if (p.isBot || !p.connected) return;
      p.emit('xiangqi_match_start', buildStatePayloadForPlayer(match, idx, null));
      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });

    if (isBot && match.colors[1] === 'r') {
      scheduleAIMove(matchId);
    }
  }

  function scheduleAIMove(matchId) {
    const match = matches.get(matchId);
    if (!match || match.ended || !match.isBot) return;
    clearAiTimer(match);
    match.aiTimer = safeTimeout(() => {
      const active = matches.get(matchId);
      if (!active || active.ended || !active.isBot) return;
      active.aiTimer = null;
      if (active.game.turn !== active.colors[1]) return;

      const aiMove = chooseAIMove(active.game, active.aiDifficulty || 'medium');
      if (!aiMove) return;
      executeMove(active, matchId, 1, aiMove.from, aiMove.to);
    }, T_AI_DELAY);
  }

  function executeMove(match, matchId, playerIdx, from, to) {
    const color = match.colors[playerIdx];
    if (match.game.turn !== color) return false;

    // Check remaining time for current mover before applying move (PvP only)
    let remainingAfterMove = match.clocks[color];
    if (!match.isBot && match.turnStartedAt) {
      const elapsed = Math.max(0, Date.now() - match.turnStartedAt);
      remainingAfterMove = Math.max(0, match.clocks[color] - elapsed);
      if (remainingAfterMove <= 0) {
        match.clocks[color] = 0;
        finishMatch(matchId, { winnerColor: color === 'r' ? 'b' : 'r', reason: 'timeout' });
        return false;
      }
    }

    // Save snapshot before human move in AI mode so Undo restores cleanly to human's turn
    const snapshotBeforeHumanMove = match.isBot && playerIdx === 0 ? cloneGameState(match.game) : null;

    const res = makeMove(match.game, from, to);
    if (!res) return false;

    if (snapshotBeforeHumanMove) {
      match.undoStack.push(snapshotBeforeHumanMove);
      if (match.undoStack.length > 60) match.undoStack.shift();
    }

    if (!match.isBot && match.turnStartedAt) {
      match.clocks[color] = remainingAfterMove;
    }

    match.game = res.state;
    match.drawOfferBy = null;
    clearClockTimer(match);

    if (!res.status.over && !match.isBot) {
      scheduleFlagTimer(matchId);
    } else {
      match.turnStartedAt = null;
    }

    match.players.forEach((p, idx) => {
      if (p.isBot || !p.connected) return;
      p.emit('xiangqi_state_update', buildStatePayloadForPlayer(match, idx, res.move));
    });

    if (res.status.over) {
      finishMatch(matchId, { winnerColor: res.status.winner, reason: res.status.reason });
    } else if (match.isBot && match.game.turn === match.colors[1]) {
      scheduleAIMove(matchId);
    }
    return true;
  }

  function tryMatchQueue(minutes) {
    const arr = queues.get(minutes);
    if (!arr) return;
    while (arr.length >= 2) {
      const p1 = arr.shift();
      const p2 = arr.shift();
      if (!p1.connected || !p2.connected || p1 === p2) {
        if (p1.connected) arr.unshift(p1);
        else if (p2.connected) arr.unshift(p2);
        continue;
      }
      startMatch(p1, p2, { minutes });
    }
  }

  function registerSocket(socket) {
    socket.on('xiangqi_play_ai', ({ difficulty, playerColor } = {}) => {
      if (socket.xiangqiMatchId && matches.has(socket.xiangqiMatchId)) {
        const prev = matches.get(socket.xiangqiMatchId);
        if (prev && prev.isBot) {
          clearAiTimer(prev);
          clearDisconnectTimers(prev);
          prev.ended = true;
          matches.delete(socket.xiangqiMatchId);
          socket.xiangqiMatchId = null;
        } else {
          socket.emit('xiangqi_error', { message: 'Bạn đang trong một ván Cờ Tướng 1v1.' });
          return;
        }
      }
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      const diff = ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium';
      const labelMap = { easy: 'Dễ', medium: 'Trung bình', hard: 'Khó' };
      const bot = {
        id: 'xq_bot_' + Math.random().toString(36).slice(2, 7),
        isBot: true,
        connected: true,
        user: { id: null, username: `Máy AI (${labelMap[diff]})`, avatar: 'preset:bot' },
        emit: () => {},
      };
      const redIdx = playerColor === 'b' ? 1 : 0;
      startMatch(socket, bot, { minutes: 10, redIdx, isBot: true, aiDifficulty: diff });
    });

    socket.on('xiangqi_join_queue', ({ minutes } = {}) => {
      if (socket.xiangqiMatchId && matches.has(socket.xiangqiMatchId)) {
        socket.emit('xiangqi_error', { message: 'Bạn đang trong một ván Cờ Tướng.' });
        return;
      }
      leaveRoom(socket, { notifyOther: true });
      removeFromQueues(socket);
      const cleanMins = normalizeMinutes(minutes);
      queues.get(cleanMins).push(socket);
      socket.emit('xiangqi_queue_joined', { minutes: cleanMins });
      tryMatchQueue(cleanMins);
    });

    socket.on('xiangqi_leave_queue', () => {
      removeFromQueues(socket);
      socket.emit('xiangqi_queue_left');
    });

    socket.on('xiangqi_create_room', ({ minutes } = {}) => {
      if (socket.xiangqiMatchId && matches.has(socket.xiangqiMatchId)) {
        socket.emit('xiangqi_error', { message: 'Bạn đang trong một ván Cờ Tướng.' });
        return;
      }
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      const code = makeCode();
      const room = { code, minutes: normalizeMinutes(minutes), host: socket, guest: null };
      rooms.set(code, room);
      socket.xiangqiRoomCode = code;
      emitRoomState(room);
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
    });

    socket.on('xiangqi_set_time', ({ minutes } = {}) => {
      const code = socket.xiangqiRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) return;
      room.minutes = normalizeMinutes(minutes);
      emitRoomState(room);
    });

    socket.on('xiangqi_join_room', ({ code } = {}) => {
      const normalized = String(code || '').trim().toUpperCase();
      const room = rooms.get(normalized);
      if (!room) {
        socket.emit('xiangqi_error', { message: 'Không tìm thấy phòng Cờ Tướng với mã này.' });
        return;
      }
      if (room.host === socket) {
        socket.emit('xiangqi_error', { message: 'Bạn đang là chủ phòng này rồi.' });
        return;
      }
      if (!room.host.connected) {
        rooms.delete(normalized);
        socket.emit('xiangqi_error', { message: 'Chủ phòng đã rời đi.' });
        return;
      }
      if (room.guest && room.guest !== socket) {
        socket.emit('xiangqi_error', { message: 'Phòng Cờ Tướng này đã đủ 2 người chơi.' });
        return;
      }
      if (socket.xiangqiMatchId && matches.has(socket.xiangqiMatchId)) {
        socket.emit('xiangqi_error', { message: 'Bạn đang trong một ván Cờ Tướng khác.' });
        return;
      }

      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });
      room.guest = socket;
      socket.xiangqiRoomCode = normalized;
      emitRoomState(room);
      room.host.emit('xiangqi_notice', { message: `${socket.user.username} đã vào phòng Cờ Tướng!` });
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
    });

    socket.on('xiangqi_kick_guest', () => {
      const code = socket.xiangqiRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket || !room.guest) return;
      const guest = room.guest;
      room.guest = null;
      guest.xiangqiRoomCode = null;
      if (guest.connected) guest.emit('xiangqi_room_closed', { message: 'Chủ phòng đã mời bạn ra khỏi phòng.' });
      emitRoomState(room);
      if (notifyFriendsPresence && guest.user && guest.user.id) notifyFriendsPresence(guest.user.id);
    });

    socket.on('xiangqi_leave_room', () => {
      leaveRoom(socket, { notifyOther: true });
    });

    socket.on('xiangqi_start_room', () => {
      const code = socket.xiangqiRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) {
        socket.emit('xiangqi_error', { message: 'Chỉ chủ phòng mới có thể bắt đầu ván đấu.' });
        return;
      }
      if (!room.guest || !room.guest.connected) {
        socket.emit('xiangqi_error', { message: 'Cần đủ 2 kỳ thủ để bắt đầu.' });
        return;
      }
      rooms.delete(code);
      const { host, guest, minutes } = room;
      host.xiangqiRoomCode = null;
      guest.xiangqiRoomCode = null;
      startMatch(host, guest, { minutes });
    });

    socket.on('xiangqi_move', ({ matchId, from, to } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2) return;
      const ok = executeMove(
        match,
        matchId,
        idx,
        [Number(from[0]), Number(from[1])],
        [Number(to[0]), Number(to[1])]
      );
      if (!ok) {
        socket.emit('xiangqi_error', { message: 'Nước đi không hợp lệ.' });
      }
    });

    socket.on('xiangqi_undo', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended || !match.isBot) return;
      const idx = match.players.indexOf(socket);
      if (idx !== 0) return;
      if (!match.undoStack || match.undoStack.length === 0) {
        socket.emit('xiangqi_notice', { message: 'Chưa có nước đi nào để đi lại.' });
        return;
      }
      clearAiTimer(match);
      match.game = match.undoStack.pop();
      socket.emit('xiangqi_state_update', buildStatePayloadForPlayer(match, 0, null, { undone: true }));
    });

    socket.on('xiangqi_offer_draw', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended || match.isBot) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      if (match.drawOfferBy === idx) return;

      if (match.drawOfferBy === 1 - idx) {
        finishMatch(matchId, { winnerColor: null, reason: 'draw_agreed' });
        return;
      }

      match.drawOfferBy = idx;
      const opp = match.players[1 - idx];
      socket.emit('xiangqi_notice', { message: 'Đã gửi lời xin hòa tới đối thủ.' });
      if (opp && opp.connected) {
        opp.emit('xiangqi_draw_offered', { matchId, fromUsername: socket.user.username });
      }
    });

    socket.on('xiangqi_respond_draw', ({ matchId, accept } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended || match.isBot) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1 || match.drawOfferBy !== 1 - idx) return;
      const opp = match.players[1 - idx];

      if (accept) {
        finishMatch(matchId, { winnerColor: null, reason: 'draw_agreed' });
      } else {
        match.drawOfferBy = null;
        if (opp && opp.connected) {
          opp.emit('xiangqi_notice', { message: `${socket.user.username} đã từ chối lời xin hòa.` });
        }
      }
    });

    socket.on('xiangqi_resign', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      const winnerColor = match.colors[1 - idx];
      finishMatch(matchId, { winnerColor, reason: 'resign' });
    });

    socket.on('xiangqi_leave_match', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      if (match.isBot) {
        clearAiTimer(match);
        clearDisconnectTimers(match);
        match.ended = true;
        matches.delete(matchId);
        if (socket.xiangqiMatchId === matchId) socket.xiangqiMatchId = null;
        if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
      } else {
        finishMatch(matchId, { winnerColor: match.colors[1 - idx], reason: 'resign' });
      }
    });

    socket.on('xiangqi_chat', ({ matchId, text } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended || match.isBot) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;

      const msg = String(text || '').normalize('NFC').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140);
      if (!msg) return;
      const now = Date.now();
      if (socket.lastXiangqiChatAt && now - socket.lastXiangqiChatAt < 500) return;
      socket.lastXiangqiChatAt = now;

      match.players.forEach((p, i) => {
        if (!p.isBot && p.connected) {
          p.emit('xiangqi_chat', {
            matchId,
            from: i === idx ? 'you' : 'opponent',
            username: socket.user.username,
            text: msg,
            ts: now,
          });
        }
      });
    });

    socket.on('xiangqi_reconnect', ({ matchId, reconnectToken } = {}) => {
      const mid = String(matchId || '').trim();
      const match = matches.get(mid);
      if (!match || match.ended) {
        socket.emit('xiangqi_reconnect_failed', { message: 'Ván Cờ Tướng đã kết thúc hoặc không còn tồn tại.' });
        return;
      }

      let targetIdx = -1;
      for (let i = 0; i < 2; i++) {
        if (match.players[i] && match.players[i].isBot) continue;
        const tokenMatch = reconnectToken && match.reconnectTokens[i] && match.reconnectTokens[i] === reconnectToken;
        const userMatch = socket.user && socket.user.id && match.playerUserIds[i] && match.playerUserIds[i] === socket.user.id;
        if (tokenMatch || userMatch) {
          targetIdx = i;
          break;
        }
      }

      if (targetIdx === -1) {
        socket.emit('xiangqi_reconnect_failed', { message: 'Không khớp thông tin kỳ thủ trong ván đấu này.' });
        return;
      }

      const oldSocket = match.players[targetIdx];
      if (oldSocket && oldSocket !== socket && oldSocket.xiangqiMatchId === mid) {
        oldSocket.xiangqiMatchId = null;
      }

      match.players[targetIdx] = socket;
      match.disconnectedAt[targetIdx] = null;
      if (match.dcTimers[targetIdx]) {
        clearTimeout(match.dcTimers[targetIdx]);
        match.dcTimers[targetIdx] = null;
      }
      socket.xiangqiMatchId = mid;

      socket.emit('xiangqi_state_sync', buildStatePayloadForPlayer(match, targetIdx, null));

      const opp = match.players[1 - targetIdx];
      if (opp && !opp.isBot && opp.connected) {
        opp.emit('xiangqi_player_status', {
          matchId: mid,
          side: match.colors[targetIdx],
          online: true,
        });
      }

      if (match.isBot && match.game.turn === match.colors[1] && !match.aiTimer) {
        scheduleAIMove(mid);
      }

      if (notifyFriendsPresence && socket.user && socket.user.id) {
        notifyFriendsPresence(socket.user.id);
      }
    });

    socket.on('xiangqi_request_rematch', ({ matchId } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) {
        socket.emit('xiangqi_rematch_unavailable', { matchId, message: 'Phiên tái đấu đã hết hạn.' });
        return;
      }
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const oppIdx = 1 - idx;
      const opp = offer.players[oppIdx];

      if (!opp || !opp.connected) {
        deleteRematch(matchId);
        socket.emit('xiangqi_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }
      if ((opp.xiangqiMatchId && matches.has(opp.xiangqiMatchId)) || (socket.xiangqiMatchId && matches.has(socket.xiangqiMatchId))) {
        socket.emit('xiangqi_rematch_unavailable', { matchId, message: 'Không thể tái đấu lúc này.' });
        return;
      }

      if (offer.pendingBy === oppIdx) {
        const [p1, p2] = offer.players;
        const { nextRedIdx, minutes, series } = offer;
        deleteRematch(matchId);
        startMatch(p1, p2, { minutes, redIdx: nextRedIdx, series });
        return;
      }

      offer.pendingBy = idx;
      socket.emit('xiangqi_rematch_waiting', { matchId, opponent: opp.user.username });
      opp.emit('xiangqi_rematch_invite', { matchId, fromUsername: socket.user.username });
    });

    socket.on('xiangqi_respond_rematch', ({ matchId, accept } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) return;
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const opp = offer.players[1 - idx];

      if (!accept) {
        offer.pendingBy = null;
        if (opp && opp.connected) opp.emit('xiangqi_rematch_declined', { matchId, byUsername: socket.user.username });
        return;
      }
      if (!opp || !opp.connected) {
        deleteRematch(matchId);
        socket.emit('xiangqi_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }
      const [p1, p2] = offer.players;
      const { nextRedIdx, minutes, series } = offer;
      deleteRematch(matchId);
      startMatch(p1, p2, { minutes, redIdx: nextRedIdx, series });
    });

    socket.on('disconnect', () => {
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });
      clearRematchesForSocket(socket, `${socket.user.username} đã thoát.`);

      if (socket.xiangqiMatchId) {
        const mid = socket.xiangqiMatchId;
        const match = matches.get(mid);
        if (match && !match.ended) {
          const idx = match.players.indexOf(socket);
          if (idx !== -1) {
            match.disconnectedAt[idx] = Date.now();
            const opp = match.players[1 - idx];
            if (opp && !opp.isBot && opp.connected) {
              opp.emit('xiangqi_player_status', {
                matchId: mid,
                side: match.colors[idx],
                online: false,
              });
            }

            if (match.dcTimers[idx]) clearTimeout(match.dcTimers[idx]);
            const grace = match.isBot ? T_AI_DC_GRACE : T_PVP_DC_GRACE;
            match.dcTimers[idx] = safeTimeout(() => {
              const active = matches.get(mid);
              if (!active || active.ended || !active.disconnectedAt[idx]) return;
              if (active.isBot) {
                clearAiTimer(active);
                clearDisconnectTimers(active);
                active.ended = true;
                matches.delete(mid);
              } else {
                finishMatch(mid, { winnerColor: active.colors[1 - idx], reason: 'opponent_left' });
              }
            }, grace);
          }
        }
      }
    });
  }

  function isInGame(socket) {
    return Boolean(socket.xiangqiMatchId && matches.has(socket.xiangqiMatchId));
  }

  function isInRoom(socket) {
    return Boolean(socket.xiangqiRoomCode && rooms.has(socket.xiangqiRoomCode));
  }

  return { registerSocket, isInGame, isInRoom };
}

module.exports = { attachXiangqi };
