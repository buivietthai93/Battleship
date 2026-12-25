// Real-time 1v1 & AI Chess matchmaking, private rooms, clocks, draw offers & rematch.

const {
  createInitialState,
  makeMove,
  evaluateGameStatus,
  serializeLegalMoves,
  findKing,
  chooseAIMove,
} = require('./chessEngine');

const VALID_TIME_MINUTES = new Set([8, 10, 15, 20]);

function normalizeMinutes(raw) {
  const n = Number(raw);
  return VALID_TIME_MINUTES.has(n) ? n : 10;
}

function attachChess({ publicPlayerInfo, notifyFriendsPresence, db }) {
  const rooms = new Map(); // code -> { code, minutes, host: socket, guest: socket | null }
  const matches = new Map(); // matchId -> active match
  const rematches = new Map(); // matchId -> { players: [s1, s2], nextWhiteIdx, minutes, series, pendingBy, timeout }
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
    return 'chess_' + Math.random().toString(36).slice(2, 10);
  }

  function removeFromQueues(socket) {
    for (const [m, arr] of queues.entries()) {
      queues.set(m, arr.filter((s) => s !== socket));
    }
  }

  function chessPlayerInfo(socket) {
    if (socket.isBot) {
      return {
        id: null,
        username: socket.user.username,
        avatar: 'preset:bot',
        chessWins: 0,
        chessLosses: 0,
        chessDraws: 0,
        isGuest: true,
        isBot: true,
      };
    }
    const base = publicPlayerInfo(socket);
    return {
      ...base,
      chessWins: socket.user.chessWins || 0,
      chessLosses: socket.user.chessLosses || 0,
      chessDraws: socket.user.chessDraws || 0,
      isBot: false,
    };
  }

  function emitRoomState(room) {
    if (room.host && room.host.connected) {
      room.host.emit('chess_room_state', {
        code: room.code,
        minutes: room.minutes,
        isHost: true,
        self: chessPlayerInfo(room.host),
        opponent: room.guest ? chessPlayerInfo(room.guest) : null,
      });
    }
    if (room.guest && room.guest.connected) {
      room.guest.emit('chess_room_state', {
        code: room.code,
        minutes: room.minutes,
        isHost: false,
        self: chessPlayerInfo(room.guest),
        opponent: chessPlayerInfo(room.host),
      });
    }
  }

  function leaveRoom(socket, { notifyOther = true } = {}) {
    const code = socket.chessRoomCode;
    if (!code) return;
    socket.chessRoomCode = null;
    const room = rooms.get(code);
    if (!room) return;

    if (room.host === socket) {
      rooms.delete(code);
      const guest = room.guest;
      room.guest = null;
      if (guest) {
        guest.chessRoomCode = null;
        if (notifyOther && guest.connected) {
          guest.emit('chess_room_closed', { message: 'Chủ phòng đã hủy phòng Cờ Vua.' });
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
        room.host.emit('chess_notice', { message: `${socket.user.username} đã rời phòng Cờ Vua.` });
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
        other.emit('chess_rematch_unavailable', { matchId, message: reason });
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

  function getLiveClocks(match) {
    const clocks = { w: match.clocks.w, b: match.clocks.b };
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
    match.clockTimer = setTimeout(() => {
      const active = matches.get(matchId);
      if (!active || active.ended) return;
      active.clocks[active.game.turn] = 0;
      const winnerColor = active.game.turn === 'w' ? 'b' : 'w';
      finishMatch(matchId, { winnerColor, reason: 'timeout' });
    }, remMs);
    if (typeof match.clockTimer.unref === 'function') match.clockTimer.unref();
  }

  function buildStatePayloadForPlayer(match, idx, lastMove = null) {
    const color = match.colors[idx];
    const oppIdx = 1 - idx;
    const status = evaluateGameStatus(match.game);
    const isMyTurn = !match.ended && match.game.turn === color;
    const checkKing = status.inCheck ? findKing(match.game.board, match.game.turn) : null;

    return {
      matchId: match.matchId,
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
      checkKing,
      lastMove,
      history: match.game.history,
      captured: match.game.captured,
      clocks: getLiveClocks(match),
      turnStartedAt: match.turnStartedAt,
      series: { self: match.series[idx], opponent: match.series[oppIdx] },
      self: chessPlayerInfo(match.players[idx]),
      opponent: chessPlayerInfo(match.players[oppIdx]),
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
    matches.delete(matchId);

    const winnerIdx = winnerColor ? match.colors.indexOf(winnerColor) : -1;
    const nextSeries = [...match.series];

    if (!match.isBot) {
      if (winnerIdx === 0 || winnerIdx === 1) {
        nextSeries[winnerIdx] += 1;
        const winner = match.players[winnerIdx].user;
        const loser = match.players[1 - winnerIdx].user;
        if (winner && winner.id) {
          winner.chessWins = (winner.chessWins || 0) + 1;
          if (db && db.incrementChessWins) {
            db.incrementChessWins(winner.id).catch((e) => console.error('[CHESS] DB err:', e.message));
          }
        }
        if (loser && loser.id) {
          loser.chessLosses = (loser.chessLosses || 0) + 1;
          if (db && db.incrementChessLosses) {
            db.incrementChessLosses(loser.id).catch((e) => console.error('[CHESS] DB err:', e.message));
          }
        }
      } else {
        for (const p of match.players) {
          if (p.user && p.user.id) {
            p.user.chessDraws = (p.user.chessDraws || 0) + 1;
            if (db && db.incrementChessDraws) {
              db.incrementChessDraws(p.user.id).catch((e) => console.error('[CHESS] DB err:', e.message));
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
      if (p.chessMatchId === matchId) p.chessMatchId = null;
      if (p.isBot || !p.connected) return;
      const oppIdx = 1 - idx;
      let outcome = 'draw';
      if (winnerIdx === idx) outcome = 'win';
      else if (winnerIdx === oppIdx) outcome = 'lose';

      p.emit('chess_match_over', {
        matchId,
        isBot: Boolean(match.isBot),
        outcome,
        reason,
        winnerColor: winnerColor || null,
        clocks: match.clocks,
        series: { self: nextSeries[idx], opponent: nextSeries[oppIdx] },
        self: chessPlayerInfo(p),
        opponent: chessPlayerInfo(match.players[oppIdx]),
        canRematch,
      });

      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });

    if (!match.isBot && canRematch) {
      deleteRematch(matchId);
      const timeout = setTimeout(() => rematches.delete(matchId), 5 * 60 * 1000);
      if (typeof timeout.unref === 'function') timeout.unref();
      rematches.set(matchId, {
        players: match.players,
        nextWhiteIdx: 1 - match.whiteIdx,
        minutes: match.minutes,
        series: nextSeries,
        pendingBy: null,
        timeout,
      });
    }
  }

  function startMatch(p1, p2, { minutes = 10, whiteIdx = null, series = [0, 0], isBot = false, aiDifficulty = 'medium' } = {}) {
    removeFromQueues(p1);
    if (!isBot) removeFromQueues(p2);
    leaveRoom(p1, { notifyOther: false });
    if (!isBot) leaveRoom(p2, { notifyOther: false });

    const cleanMins = normalizeMinutes(minutes);
    const wIdx = whiteIdx === 0 || whiteIdx === 1 ? whiteIdx : (isBot ? 0 : (Math.random() < 0.5 ? 0 : 1));
    const colors = wIdx === 0 ? ['w', 'b'] : ['b', 'w'];
    const matchId = makeMatchId();
    const initialMs = cleanMins * 60 * 1000;

    const match = {
      matchId,
      isBot,
      aiDifficulty,
      minutes: cleanMins,
      players: [p1, p2],
      colors,
      whiteIdx: wIdx,
      game: createInitialState(),
      clocks: { w: initialMs, b: initialMs },
      turnStartedAt: Date.now(),
      clockTimer: null,
      series: [...series],
      drawOfferBy: null,
      ended: false,
    };

    matches.set(matchId, match);
    p1.chessMatchId = matchId;
    if (!isBot) p2.chessMatchId = matchId;

    if (!isBot) {
      scheduleFlagTimer(matchId);
    }

    match.players.forEach((p, idx) => {
      if (p.isBot || !p.connected) return;
      p.emit('chess_match_start', buildStatePayloadForPlayer(match, idx, null));
      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });

    if (isBot && match.colors[1] === 'w') {
      scheduleAIMove(matchId);
    }
  }

  function scheduleAIMove(matchId) {
    const delay = process.env.CHESS_BOT_DELAY_MS ? Number(process.env.CHESS_BOT_DELAY_MS) : 450;
    const t = setTimeout(() => {
      const match = matches.get(matchId);
      if (!match || match.ended || !match.isBot) return;
      if (match.game.turn !== match.colors[1]) return;

      const aiMove = chooseAIMove(match.game, match.aiDifficulty || 'medium');
      if (!aiMove) return;
      executeMove(match, matchId, 1, aiMove.from, aiMove.to, aiMove.promotion || 'Q');
    }, delay);
    if (typeof t.unref === 'function') t.unref();
  }

  function executeMove(match, matchId, playerIdx, from, to, promotion) {
    const color = match.colors[playerIdx];
    if (match.game.turn !== color) return false;

    // Check remaining time for current mover before applying move (PvP only)
    let remainingAfterMove = match.clocks[color];
    if (!match.isBot && match.turnStartedAt) {
      const elapsed = Math.max(0, Date.now() - match.turnStartedAt);
      remainingAfterMove = Math.max(0, match.clocks[color] - elapsed);
      if (remainingAfterMove <= 0) {
        match.clocks[color] = 0;
        finishMatch(matchId, { winnerColor: color === 'w' ? 'b' : 'w', reason: 'timeout' });
        return false;
      }
    }

    const res = makeMove(match.game, from, to, promotion);
    if (!res) return false;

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
      p.emit('chess_state_update', buildStatePayloadForPlayer(match, idx, res.move));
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
    socket.on('chess_play_ai', ({ difficulty, playerColor } = {}) => {
      if (socket.chessMatchId && matches.has(socket.chessMatchId)) {
        const prev = matches.get(socket.chessMatchId);
        if (prev && prev.isBot) {
          matches.delete(socket.chessMatchId);
          socket.chessMatchId = null;
        } else {
          socket.emit('chess_error', { message: 'Bạn đang trong một ván Cờ Vua.' });
          return;
        }
      }
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      const diff = ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium';
      const labelMap = { easy: 'Dễ', medium: 'Trung bình', hard: 'Khó' };
      const bot = {
        id: 'chess_bot_' + Math.random().toString(36).slice(2, 7),
        isBot: true,
        connected: true,
        user: { id: null, username: `Máy AI (${labelMap[diff]})`, avatar: 'preset:bot' },
        emit: () => {},
      };
      const whiteIdx = playerColor === 'b' ? 1 : 0;
      startMatch(socket, bot, { minutes: 10, whiteIdx, isBot: true, aiDifficulty: diff });
    });

    socket.on('chess_join_queue', ({ minutes } = {}) => {
      if (socket.chessMatchId && matches.has(socket.chessMatchId)) {
        socket.emit('chess_error', { message: 'Bạn đang trong một ván Cờ Vua.' });
        return;
      }
      leaveRoom(socket, { notifyOther: true });
      removeFromQueues(socket);
      const cleanMins = normalizeMinutes(minutes);
      queues.get(cleanMins).push(socket);
      socket.emit('chess_queue_joined', { minutes: cleanMins });
      tryMatchQueue(cleanMins);
    });

    socket.on('chess_leave_queue', () => {
      removeFromQueues(socket);
      socket.emit('chess_queue_left');
    });

    socket.on('chess_create_room', ({ minutes } = {}) => {
      if (socket.chessMatchId && matches.has(socket.chessMatchId)) {
        socket.emit('chess_error', { message: 'Bạn đang trong một ván Cờ Vua.' });
        return;
      }
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      const code = makeCode();
      const room = { code, minutes: normalizeMinutes(minutes), host: socket, guest: null };
      rooms.set(code, room);
      socket.chessRoomCode = code;
      emitRoomState(room);
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
    });

    socket.on('chess_set_time', ({ minutes } = {}) => {
      const code = socket.chessRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) return;
      room.minutes = normalizeMinutes(minutes);
      emitRoomState(room);
    });

    socket.on('chess_join_room', ({ code } = {}) => {
      const normalized = String(code || '').trim().toUpperCase();
      const room = rooms.get(normalized);
      if (!room) {
        socket.emit('chess_error', { message: 'Không tìm thấy phòng Cờ Vua với mã này.' });
        return;
      }
      if (room.host === socket) {
        socket.emit('chess_error', { message: 'Bạn đang là chủ phòng này rồi.' });
        return;
      }
      if (!room.host.connected) {
        rooms.delete(normalized);
        socket.emit('chess_error', { message: 'Chủ phòng đã rời đi.' });
        return;
      }
      if (room.guest && room.guest !== socket) {
        socket.emit('chess_error', { message: 'Phòng Cờ Vua này đã đủ 2 người chơi.' });
        return;
      }
      if (socket.chessMatchId && matches.has(socket.chessMatchId)) {
        socket.emit('chess_error', { message: 'Bạn đang trong một ván Cờ Vua khác.' });
        return;
      }

      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });
      room.guest = socket;
      socket.chessRoomCode = normalized;
      emitRoomState(room);
      room.host.emit('chess_notice', { message: `${socket.user.username} đã vào phòng Cờ Vua!` });
      if (notifyFriendsPresence) notifyFriendsPresence(socket.user.id);
    });

    socket.on('chess_kick_guest', () => {
      const code = socket.chessRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket || !room.guest) return;
      const guest = room.guest;
      room.guest = null;
      guest.chessRoomCode = null;
      if (guest.connected) guest.emit('chess_room_closed', { message: 'Chủ phòng đã mời bạn ra khỏi phòng.' });
      emitRoomState(room);
      if (notifyFriendsPresence) notifyFriendsPresence(guest.user.id);
    });

    socket.on('chess_leave_room', () => {
      leaveRoom(socket, { notifyOther: true });
    });

    socket.on('chess_start_room', () => {
      const code = socket.chessRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) {
        socket.emit('chess_error', { message: 'Chỉ chủ phòng mới có thể bắt đầu ván đấu.' });
        return;
      }
      if (!room.guest || !room.guest.connected) {
        socket.emit('chess_error', { message: 'Cần đủ 2 người chơi để bắt đầu.' });
        return;
      }
      rooms.delete(code);
      const { host, guest, minutes } = room;
      host.chessRoomCode = null;
      guest.chessRoomCode = null;
      startMatch(host, guest, { minutes });
    });

    socket.on('chess_move', ({ matchId, from, to, promotion } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2) return;
      executeMove(match, matchId, idx, [Number(from[0]), Number(from[1])], [Number(to[0]), Number(to[1])], promotion);
    });

    socket.on('chess_offer_draw', ({ matchId } = {}) => {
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
      socket.emit('chess_notice', { message: 'Đã gửi lời đề nghị hòa tới đối thủ.' });
      if (opp && opp.connected) {
        opp.emit('chess_draw_offered', { matchId, fromUsername: socket.user.username });
      }
    });

    socket.on('chess_respond_draw', ({ matchId, accept } = {}) => {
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
          opp.emit('chess_notice', { message: `${socket.user.username} đã từ chối lời đề nghị hòa.` });
        }
      }
    });

    socket.on('chess_resign', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      const winnerColor = match.colors[1 - idx];
      finishMatch(matchId, { winnerColor, reason: 'resign' });
    });

    socket.on('chess_chat', ({ matchId, text } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended || match.isBot) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;

      const msg = String(text || '').normalize('NFC').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140);
      if (!msg) return;
      const now = Date.now();
      if (socket.lastChessChatAt && now - socket.lastChessChatAt < 500) return;
      socket.lastChessChatAt = now;

      match.players.forEach((p, i) => {
        if (!p.isBot && p.connected) {
          p.emit('chess_chat', {
            matchId,
            from: i === idx ? 'you' : 'opponent',
            username: socket.user.username,
            text: msg,
            ts: now,
          });
        }
      });
    });

    socket.on('chess_request_rematch', ({ matchId } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) {
        socket.emit('chess_rematch_unavailable', { matchId, message: 'Phiên tái đấu đã hết hạn.' });
        return;
      }
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const oppIdx = 1 - idx;
      const opp = offer.players[oppIdx];

      if (!opp || !opp.connected) {
        deleteRematch(matchId);
        socket.emit('chess_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }
      if ((opp.chessMatchId && matches.has(opp.chessMatchId)) || (socket.chessMatchId && matches.has(socket.chessMatchId))) {
        socket.emit('chess_rematch_unavailable', { matchId, message: 'Không thể tái đấu lúc này.' });
        return;
      }

      if (offer.pendingBy === oppIdx) {
        const [p1, p2] = offer.players;
        const { nextWhiteIdx, minutes, series } = offer;
        deleteRematch(matchId);
        startMatch(p1, p2, { minutes, whiteIdx: nextWhiteIdx, series });
        return;
      }

      offer.pendingBy = idx;
      socket.emit('chess_rematch_waiting', { matchId, opponent: opp.user.username });
      opp.emit('chess_rematch_invite', { matchId, fromUsername: socket.user.username });
    });

    socket.on('chess_respond_rematch', ({ matchId, accept } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) return;
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const opp = offer.players[1 - idx];

      if (!accept) {
        offer.pendingBy = null;
        if (opp && opp.connected) opp.emit('chess_rematch_declined', { matchId, byUsername: socket.user.username });
        return;
      }
      if (!opp || !opp.connected) {
        deleteRematch(matchId);
        socket.emit('chess_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }
      const [p1, p2] = offer.players;
      const { nextWhiteIdx, minutes, series } = offer;
      deleteRematch(matchId);
      startMatch(p1, p2, { minutes, whiteIdx: nextWhiteIdx, series });
    });

    socket.on('disconnect', () => {
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });
      clearRematchesForSocket(socket, `${socket.user.username} đã thoát.`);

      if (socket.chessMatchId) {
        const mid = socket.chessMatchId;
        const match = matches.get(mid);
        if (match && !match.ended) {
          const idx = match.players.indexOf(socket);
          if (idx !== -1) {
            if (match.isBot) {
              clearClockTimer(match);
              matches.delete(mid);
            } else {
              finishMatch(mid, { winnerColor: match.colors[1 - idx], reason: 'opponent_left' });
            }
          }
        }
      }
    });
  }

  function isInGame(socket) {
    return Boolean(socket.chessMatchId && matches.has(socket.chessMatchId));
  }

  function isInRoom(socket) {
    return Boolean(socket.chessRoomCode && rooms.has(socket.chessRoomCode));
  }

  return { registerSocket, isInGame, isInRoom };
}

module.exports = { attachChess };
