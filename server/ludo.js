'use strict';

// Real-time Server-Authoritative Cờ Cá Ngựa (Vietnamese Ludo, 2–4 players & Bot AI)
// Features:
// - Solo vs Bot (2, 3 or 4 players — instant start)
// - Private Rooms (5-char code, host can add/remove Bots on empty seats, kick, start with >=2 seats)
// - Quick Matchmaking queues (2P / 3P / 4P)
// - Server-side dice rolling, move validation, 20s turn timer, 1.2s no-move auto-pass, 0.6s single-move auto-play
// - Reconnect recovery after page reload / brief network drop

const crypto = require('crypto');
const engine = require('./ludoEngine');

const {
  COLOR_NAMES_VI,
  COLOR_KEYS,
  defaultColorsForCount,
  createInitialState,
  getValidMoves,
  rollDice,
  applyMove,
  chooseBotMove,
} = engine;

const TURN_DURATION_MS = 20000;
const NO_MOVE_PASS_MS = 1200;
const SINGLE_MOVE_AUTO_MS = 600;
const BOT_ROLL_DELAY_MS = 650;
const BOT_MOVE_DELAY_MS = 700;
const DISCONNECTED_AUTO_MS = 3500;
const MATCH_RETENTION_MS = 10 * 60 * 1000;

const BOT_NAMES = ['Bot Đỏ', 'Bot Vàng', 'Bot Xanh lá', 'Bot Xanh dương'];
const SEAT_JOIN_ORDER = [2, 1, 3, 0]; // Prefer opposite corner (2) for balanced 2P games

function safeTimeout(fn, ms) {
  const t = setTimeout(fn, ms);
  if (t && typeof t.unref === 'function') t.unref();
  return t;
}

function attachLudo({ publicPlayerInfo, notifyFriendsPresence, db, timings = {} }) {
  const T_TURN = timings.turnMs ?? TURN_DURATION_MS;
  const T_NO_MOVE = timings.noMoveMs ?? NO_MOVE_PASS_MS;
  const T_SINGLE = timings.singleMoveMs ?? SINGLE_MOVE_AUTO_MS;
  const T_BOT_ROLL = timings.botRollMs ?? BOT_ROLL_DELAY_MS;
  const T_BOT_MOVE = timings.botMoveMs ?? BOT_MOVE_DELAY_MS;
  const T_DC_AUTO = timings.dcAutoMs ?? DISCONNECTED_AUTO_MS;

  const rooms = new Map(); // code -> { code, hostSocket, seats: [seat0..seat3] }
  const matches = new Map(); // matchId -> active match
  const queues = { 2: [], 3: [], 4: [] };

  function makeCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code;
    do {
      code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function makeMatchId() {
    return 'ludo_' + crypto.randomBytes(6).toString('hex');
  }

  function makeReconnectToken() {
    return crypto.randomBytes(12).toString('hex');
  }

  function makeBotUser(color) {
    return {
      id: null,
      username: BOT_NAMES[color] || `Bot ${color + 1}`,
      avatar: 'preset:bot',
      isBot: true,
      isGuest: true,
      ludoWins: 0,
      ludoLosses: 0,
    };
  }

  function ludoPlayerSummary(socket) {
    const base = publicPlayerInfo(socket);
    return {
      ...base,
      isBot: false,
      ludoWins: socket.user.ludoWins || 0,
      ludoLosses: socket.user.ludoLosses || 0,
    };
  }

  function removeFromQueues(socket) {
    for (const k of [2, 3, 4]) {
      queues[k] = queues[k].filter((s) => s !== socket);
    }
  }

  function serializeRoom(room, viewerSocket) {
    return {
      code: room.code,
      isHost: room.hostSocket === viewerSocket,
      hostColor: room.hostColor,
      seats: room.seats.map((seat) => ({
        color: seat.color,
        colorKey: COLOR_KEYS[seat.color],
        colorName: COLOR_NAMES_VI[seat.color],
        type: seat.type, // 'empty' | 'human' | 'bot'
        isHost: seat.type === 'human' && seat.socket === room.hostSocket,
        isSelf: seat.type === 'human' && seat.socket === viewerSocket,
        user: seat.type === 'human' ? ludoPlayerSummary(seat.socket) : seat.type === 'bot' ? makeBotUser(seat.color) : null,
      })),
      readyCount: room.seats.filter((s) => s.type !== 'empty').length,
    };
  }

  function emitRoomState(room) {
    for (const seat of room.seats) {
      if (seat.type === 'human' && seat.socket && seat.socket.connected) {
        seat.socket.emit('ludo_room_state', serializeRoom(room, seat.socket));
      }
    }
  }

  function leaveRoom(socket, { notifyOther = true } = {}) {
    const code = socket.ludoRoomCode;
    if (!code) return;
    socket.ludoRoomCode = null;
    const room = rooms.get(code);
    if (!room) return;

    if (room.hostSocket === socket) {
      rooms.delete(code);
      for (const seat of room.seats) {
        if (seat.type === 'human' && seat.socket && seat.socket !== socket) {
          seat.socket.ludoRoomCode = null;
          if (notifyOther && seat.socket.connected) {
            seat.socket.emit('ludo_room_closed', { message: 'Chủ phòng đã hủy phòng Cờ Cá Ngựa.' });
          }
          if (notifyFriendsPresence && seat.socket.user && seat.socket.user.id) {
            notifyFriendsPresence(seat.socket.user.id);
          }
        }
      }
      if (notifyFriendsPresence && socket.user && socket.user.id) {
        notifyFriendsPresence(socket.user.id);
      }
      return;
    }

    const seat = room.seats.find((s) => s.type === 'human' && s.socket === socket);
    if (seat) {
      seat.type = 'empty';
      seat.socket = null;
      emitRoomState(room);
      if (notifyOther) {
        for (const other of room.seats) {
          if (other.type === 'human' && other.socket && other.socket.connected) {
            other.socket.emit('ludo_notice', { message: `${socket.user.username} đã rời phòng.` });
          }
        }
      }
      if (notifyFriendsPresence && socket.user && socket.user.id) {
        notifyFriendsPresence(socket.user.id);
      }
    }
  }

  // ---------------- Match Timers & State Broadcast ----------------

  function clearMatchTimers(match) {
    if (!match) return;
    if (match.turnTimer) { clearTimeout(match.turnTimer); match.turnTimer = null; }
    if (match.botTimer) { clearTimeout(match.botTimer); match.botTimer = null; }
    if (match.autoTimer) { clearTimeout(match.autoTimer); match.autoTimer = null; }
  }

  function serializePlayers(match) {
    return match.activeColors.map((color) => {
      const seat = match.seatsByColor.get(color);
      return {
        color,
        colorKey: COLOR_KEYS[color],
        colorName: COLOR_NAMES_VI[color],
        isBot: seat.isBot,
        online: seat.isBot ? true : Boolean(seat.socket && seat.socket.connected),
        user: seat.user,
        homeCount: match.state.pieces.filter((p) => p.color === color && p.state === 'HOME').length,
        kicks: match.state.stats.kicksByColor[color] || 0,
      };
    });
  }

  function buildSyncPayload(match, viewerColor) {
    const validMoves =
      !match.transitioning && match.state.phase === 'MOVE' && match.state.currentColor === viewerColor
        ? getValidMoves(match.state, viewerColor, match.state.lastDice)
        : [];
    const viewerSeat = viewerColor !== null ? match.seatsByColor.get(viewerColor) : null;

    return {
      matchId: match.matchId,
      myColor: viewerColor,
      reconnectToken: viewerSeat ? viewerSeat.reconnectToken : null,
      state: match.state,
      validMoves,
      players: serializePlayers(match),
      turnDeadline: match.turnDeadline,
      turnDurationMs: T_TURN,
      serverNow: Date.now(),
      isSoloVsBot: match.isSoloVsBot,
    };
  }

  function broadcastEvent(match, eventName, payloadBuilder) {
    for (const color of match.activeColors) {
      const seat = match.seatsByColor.get(color);
      if (seat && !seat.isBot && seat.socket && seat.socket.connected) {
        const payload = typeof payloadBuilder === 'function' ? payloadBuilder(color, seat) : payloadBuilder;
        seat.socket.emit(eventName, payload);
      }
    }
  }

  function computeRankings(match) {
    return match.activeColors
      .map((color) => {
        const seat = match.seatsByColor.get(color);
        const pcs = match.state.pieces.filter((p) => p.color === color);
        const homeStepsSum = pcs.reduce((acc, p) => acc + (p.state === 'HOME' ? p.homeStep * 100 : 0), 0);
        const trackSum = pcs.reduce((acc, p) => acc + (p.state === 'TRACK' ? p.stepsMoved + 1 : 0), 0);
        return {
          color,
          colorName: COLOR_NAMES_VI[color],
          username: seat.user.username,
          avatar: seat.user.avatar || null,
          isBot: seat.isBot,
          isWinner: match.state.winner === color,
          homeCount: pcs.filter((p) => p.state === 'HOME').length,
          kicks: match.state.stats.kicksByColor[color] || 0,
          score: (match.state.winner === color ? 100000 : 0) + homeStepsSum + trackSum,
        };
      })
      .sort((a, b) => b.score - a.score);
  }

  function finishMatch(match, { winnerColor, reason = 'won' }) {
    if (!match || match.ended) return;
    match.ended = true;
    match.state.winner = winnerColor;
    match.state.phase = 'FINISHED';
    match.turnDeadline = null;
    clearMatchTimers(match);

    const rankings = computeRankings(match);

    // Record DB wins / losses for logged-in humans
    for (const color of match.activeColors) {
      const seat = match.seatsByColor.get(color);
      if (!seat || seat.isBot || !seat.user || !seat.user.id) continue;
      if (color === winnerColor) {
        seat.user.ludoWins = (seat.user.ludoWins || 0) + 1;
        if (seat.socket && seat.socket.user) seat.socket.user.ludoWins = seat.user.ludoWins;
        if (db && db.incrementLudoWins) {
          db.incrementLudoWins(seat.user.id).catch((e) => console.error('[LUDO] DB win err:', e.message));
        }
      } else {
        seat.user.ludoLosses = (seat.user.ludoLosses || 0) + 1;
        if (seat.socket && seat.socket.user) seat.socket.user.ludoLosses = seat.user.ludoLosses;
        if (db && db.incrementLudoLosses) {
          db.incrementLudoLosses(seat.user.id).catch((e) => console.error('[LUDO] DB loss err:', e.message));
        }
      }
    }

    broadcastEvent(match, 'ludo_match_over', (viewerColor, seat) => ({
      matchId: match.matchId,
      winnerColor,
      winnerName: match.seatsByColor.get(winnerColor)?.user?.username || COLOR_NAMES_VI[winnerColor],
      reason,
      myColor: viewerColor,
      outcome: viewerColor === winnerColor ? 'win' : 'lose',
      state: match.state,
      players: serializePlayers(match),
      rankings,
      myStats: {
        ludoWins: seat.user.ludoWins || 0,
        ludoLosses: seat.user.ludoLosses || 0,
      },
    }));

    for (const color of match.activeColors) {
      const seat = match.seatsByColor.get(color);
      if (seat && seat.socket && seat.socket.ludoMatchId === match.matchId) {
        seat.socket.ludoMatchId = null;
      }
      if (notifyFriendsPresence && seat && !seat.isBot && seat.user && seat.user.id) {
        notifyFriendsPresence(seat.user.id);
      }
    }

    matches.delete(match.matchId);
  }

  function scheduleCurrentPhase(match) {
    if (!match || match.ended || match.state.phase === 'FINISHED') return;
    clearMatchTimers(match);

    const curColor = match.state.currentColor;
    const seat = match.seatsByColor.get(curColor);
    if (!seat) return;

    // Bot turn
    if (seat.isBot) {
      match.turnDeadline = null;
      if (match.state.phase === 'ROLL') {
        match.botTimer = safeTimeout(() => performRoll(match, curColor, { auto: true }), T_BOT_ROLL);
      } else if (match.state.phase === 'MOVE') {
        match.botTimer = safeTimeout(() => {
          const valid = getValidMoves(match.state, curColor, match.state.lastDice);
          const pick = chooseBotMove(match.state, curColor, valid);
          if (pick) performMove(match, curColor, pick.pieceId, { auto: true });
        }, T_BOT_MOVE);
      }
      return;
    }

    // Disconnected human -> quick auto-play so other players never stall
    const isOffline = !seat.socket || !seat.socket.connected;
    const timeoutMs = isOffline ? T_DC_AUTO : T_TURN;
    match.turnDeadline = Date.now() + timeoutMs;

    if (match.state.phase === 'MOVE') {
      const valid = getValidMoves(match.state, curColor, match.state.lastDice);
      // Auto-move when there is exactly 1 valid move after 0.6s (player can still click sooner!)
      if (valid.length === 1 && !isOffline) {
        match.autoTimer = safeTimeout(() => {
          if (match.ended || match.state.phase !== 'MOVE' || match.state.currentColor !== curColor) return;
          performMove(match, curColor, valid[0].pieceId, { auto: true });
        }, T_SINGLE);
      }
    }

    match.turnTimer = safeTimeout(() => {
      if (match.ended || match.state.currentColor !== curColor) return;
      if (match.state.phase === 'ROLL') {
        performRoll(match, curColor, { auto: true });
      } else if (match.state.phase === 'MOVE') {
        const valid = getValidMoves(match.state, curColor, match.state.lastDice);
        const pick = chooseBotMove(match.state, curColor, valid);
        if (pick) performMove(match, curColor, pick.pieceId, { auto: true });
      }
    }, timeoutMs);
  }

  function performRoll(match, color, { auto = false } = {}) {
    if (!match || match.ended || match.transitioning) return;
    if (match.state.phase !== 'ROLL' || match.state.currentColor !== color) return;
    clearMatchTimers(match);

    const dice = crypto.randomInt(1, 7); // Server-authoritative cryptographic dice 1..6
    const prevColor = color;
    const res = rollDice(match.state, dice);
    if (!res.ok) return;

    if (res.turnPassed) {
      // Keep visual dice on screen for NO_MOVE_PASS_MS (1.2s) before advancing turn
      const upcomingState = res.state;
      match.transitioning = true;
      match.state.lastDice = dice;
      match.turnDeadline = null;

      broadcastEvent(match, 'ludo_dice_rolled', {
        matchId: match.matchId,
        rolledBy: prevColor,
        dice,
        auto,
        validMoves: [],
        tripleBonusForfeit: res.tripleBonusForfeit,
        noMoves: !res.tripleBonusForfeit,
        nextColor: upcomingState.currentColor,
        state: match.state,
        turnDeadline: null,
        turnDurationMs: T_TURN,
      });

      match.autoTimer = safeTimeout(() => {
        if (match.ended) return;
        match.transitioning = false;
        match.state = upcomingState;
        scheduleCurrentPhase(match);
        broadcastEvent(match, 'ludo_turn_changed', (viewerColor) => buildSyncPayload(match, viewerColor));
      }, T_NO_MOVE);
      return;
    }

    match.state = res.state;
    scheduleCurrentPhase(match);

    broadcastEvent(match, 'ludo_dice_rolled', (viewerColor) => ({
      matchId: match.matchId,
      rolledBy: prevColor,
      dice,
      auto,
      validMoves: viewerColor === prevColor ? res.validMoves : [],
      tripleBonusForfeit: false,
      noMoves: false,
      nextColor: prevColor,
      state: match.state,
      turnDeadline: match.turnDeadline,
      turnDurationMs: T_TURN,
    }));
  }

  function performMove(match, color, pieceId, { auto = false } = {}) {
    if (!match || match.ended || match.transitioning) return;
    if (match.state.phase !== 'MOVE' || match.state.currentColor !== color) return;

    const res = applyMove(match.state, pieceId);
    if (!res.ok) return;

    clearMatchTimers(match);
    match.state = res.state;

    if (res.winner !== null) {
      broadcastEvent(match, 'ludo_piece_moved', {
        matchId: match.matchId,
        movedBy: color,
        move: res.move,
        captured: res.captured,
        extraTurn: false,
        auto,
        state: match.state,
        players: serializePlayers(match),
        turnDeadline: null,
        turnDurationMs: T_TURN,
      });
      finishMatch(match, { winnerColor: res.winner, reason: 'won' });
      return;
    }

    // Small animation buffer before bot/next timer kicks in
    const animDelay = Math.min(750, 140 + (res.move.path ? res.move.path.length * 105 : 220));
    match.transitioning = true;
    match.turnDeadline = null;

    broadcastEvent(match, 'ludo_piece_moved', {
      matchId: match.matchId,
      movedBy: color,
      move: res.move,
      captured: res.captured,
      extraTurn: res.extraTurn,
      auto,
      state: match.state,
      players: serializePlayers(match),
      turnDeadline: Date.now() + animDelay + T_TURN,
      turnDurationMs: T_TURN,
    });

    match.autoTimer = safeTimeout(() => {
      if (match.ended) return;
      match.transitioning = false;
      scheduleCurrentPhase(match);
      broadcastEvent(match, 'ludo_turn_changed', (viewerColor) => buildSyncPayload(match, viewerColor));
    }, animDelay);
  }

  function startMatchFromSeats(seatConfigs, { isSoloVsBot = false } = {}) {
    const activeColors = seatConfigs.map((s) => s.color).sort((a, b) => a - b);
    const matchId = makeMatchId();
    const state = createInitialState(activeColors, activeColors[0]);
    const seatsByColor = new Map();

    for (const cfg of seatConfigs) {
      const isBot = cfg.type === 'bot';
      const token = isBot ? null : makeReconnectToken();
      const userObj = isBot ? makeBotUser(cfg.color) : ludoPlayerSummary(cfg.socket);
      seatsByColor.set(cfg.color, {
        color: cfg.color,
        isBot,
        socket: isBot ? null : cfg.socket,
        user: userObj,
        reconnectToken: token,
        disconnectedAt: null,
      });
      if (!isBot && cfg.socket) {
        removeFromQueues(cfg.socket);
        leaveRoom(cfg.socket, { notifyOther: false });
        cfg.socket.ludoMatchId = matchId;
      }
    }

    const match = {
      matchId,
      activeColors,
      seatsByColor,
      state,
      isSoloVsBot,
      ended: false,
      transitioning: false,
      turnDeadline: null,
      turnTimer: null,
      botTimer: null,
      autoTimer: null,
      createdAt: Date.now(),
    };

    matches.set(matchId, match);
    scheduleCurrentPhase(match);

    broadcastEvent(match, 'ludo_match_start', (viewerColor) => buildSyncPayload(match, viewerColor));

    for (const color of activeColors) {
      const seat = seatsByColor.get(color);
      if (notifyFriendsPresence && !seat.isBot && seat.user && seat.user.id) {
        notifyFriendsPresence(seat.user.id);
      }
    }
    return match;
  }

  function tryMatchQueue(playerCount) {
    const q = queues[playerCount];
    if (!q) return;
    // Purge disconnected sockets
    queues[playerCount] = q.filter((s) => s.connected);
    while (queues[playerCount].length >= playerCount) {
      const picked = queues[playerCount].splice(0, playerCount);
      const colors = defaultColorsForCount(playerCount);
      const seatConfigs = picked.map((sock, idx) => ({
        color: colors[idx],
        type: 'human',
        socket: sock,
      }));
      startMatchFromSeats(seatConfigs, { isSoloVsBot: false });
    }
  }

  function handlePlayerLeaveMatch(socket, matchId) {
    const match = matches.get(matchId);
    if (!match || match.ended) return;

    let leavingColor = null;
    for (const [color, seat] of match.seatsByColor.entries()) {
      if (!seat.isBot && seat.socket === socket) {
        leavingColor = color;
        break;
      }
    }
    if (leavingColor === null) return;

    const leavingSeat = match.seatsByColor.get(leavingColor);
    if (socket.ludoMatchId === matchId) socket.ludoMatchId = null;

    // Record loss for logged-in player who quits mid-match
    if (leavingSeat.user && leavingSeat.user.id && db && db.incrementLudoLosses) {
      leavingSeat.user.ludoLosses = (leavingSeat.user.ludoLosses || 0) + 1;
      if (socket.user) socket.user.ludoLosses = leavingSeat.user.ludoLosses;
      db.incrementLudoLosses(leavingSeat.user.id).catch(() => {});
    }

    const otherHumans = match.activeColors.filter((c) => {
      const s = match.seatsByColor.get(c);
      return c !== leavingColor && !s.isBot && s.socket && s.socket.connected;
    });

    // If 2-player match, other player wins immediately
    if (match.activeColors.length === 2) {
      const winnerColor = match.activeColors.find((c) => c !== leavingColor);
      finishMatch(match, { winnerColor, reason: 'opponent_left' });
      return;
    }

    // If no humans remain at all -> terminate match cleanly
    if (otherHumans.length === 0) {
      clearMatchTimers(match);
      match.ended = true;
      matches.delete(matchId);
      return;
    }

    // In 3P/4P match, replace leaver with Bot so remaining players can finish!
    leavingSeat.isBot = true;
    leavingSeat.socket = null;
    leavingSeat.reconnectToken = null;
    leavingSeat.user = { ...leavingSeat.user, username: `[Bot] ${leavingSeat.user.username}`, isBot: true };

    broadcastEvent(match, 'ludo_notice', {
      message: `${leavingSeat.user.username.replace('[Bot] ', '')} đã rời trận — Bot sẽ tiếp quản ghế ${COLOR_NAMES_VI[leavingColor]}.`,
    });
    broadcastEvent(match, 'ludo_turn_changed', (viewerColor) => buildSyncPayload(match, viewerColor));

    if (match.state.currentColor === leavingColor && !match.transitioning) {
      scheduleCurrentPhase(match);
    }
  }

  // ---------------- Socket Handlers ----------------

  function registerSocket(socket) {
    // 1. Instant Solo vs Bot (2, 3, or 4 players)
    socket.on('ludo_play_ai', ({ playerCount } = {}) => {
      const count = [2, 3, 4].includes(Number(playerCount)) ? Number(playerCount) : 4;
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });
      if (socket.ludoMatchId && matches.has(socket.ludoMatchId)) {
        handlePlayerLeaveMatch(socket, socket.ludoMatchId);
      }

      const colors = defaultColorsForCount(count);
      const seatConfigs = colors.map((c, idx) =>
        idx === 0
          ? { color: c, type: 'human', socket }
          : { color: c, type: 'bot', socket: null }
      );
      startMatchFromSeats(seatConfigs, { isSoloVsBot: true });
    });

    // 2. Private Room (2–4 players + optional Bots)
    socket.on('ludo_create_room', () => {
      if (socket.ludoMatchId && matches.has(socket.ludoMatchId)) {
        socket.emit('ludo_error', { message: 'Bạn đang ở trong một ván Cờ Cá Ngựa.' });
        return;
      }
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      const code = makeCode();
      const seats = [0, 1, 2, 3].map((c) => ({
        color: c,
        type: c === 0 ? 'human' : 'empty',
        socket: c === 0 ? socket : null,
      }));
      const room = { code, hostSocket: socket, hostColor: 0, seats };
      rooms.set(code, room);
      socket.ludoRoomCode = code;
      emitRoomState(room);
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
    });

    socket.on('ludo_join_room', ({ code } = {}) => {
      const normalized = String(code || '').trim().toUpperCase();
      const room = rooms.get(normalized);
      if (!room) {
        socket.emit('ludo_error', { message: 'Không tìm thấy phòng Cờ Cá Ngựa với mã này.' });
        return;
      }
      if (room.seats.some((s) => s.type === 'human' && s.socket === socket)) {
        emitRoomState(room);
        return;
      }
      if (socket.ludoMatchId && matches.has(socket.ludoMatchId)) {
        socket.emit('ludo_error', { message: 'Bạn đang ở trong một ván Cờ Cá Ngựa khác.' });
        return;
      }

      // Pick preferred open seat (prefer opposite corner #2 first for balanced 2P)
      let openSeat = null;
      for (const c of SEAT_JOIN_ORDER) {
        if (room.seats[c].type === 'empty') {
          openSeat = room.seats[c];
          break;
        }
      }
      if (!openSeat) {
        socket.emit('ludo_error', { message: 'Phòng này đã đủ 4 ghế (chủ phòng có thể bớt Bot để nhường chỗ).' });
        return;
      }

      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      openSeat.type = 'human';
      openSeat.socket = socket;
      socket.ludoRoomCode = normalized;
      emitRoomState(room);
      if (room.hostSocket && room.hostSocket.connected) {
        room.hostSocket.emit('ludo_notice', { message: `${socket.user.username} đã vào phòng Cờ Cá Ngựa!` });
      }
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
    });

    socket.on('ludo_toggle_bot', ({ color } = {}) => {
      const code = socket.ludoRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.hostSocket !== socket) {
        socket.emit('ludo_error', { message: 'Chỉ chủ phòng mới có thể thêm/bớt Bot.' });
        return;
      }
      const c = Number(color);
      if (!Number.isInteger(c) || c < 0 || c > 3) return;
      const seat = room.seats[c];
      if (seat.type === 'human') {
        socket.emit('ludo_error', { message: 'Ghế này đang có người chơi ngồi.' });
        return;
      }
      seat.type = seat.type === 'bot' ? 'empty' : 'bot';
      emitRoomState(room);
    });

    socket.on('ludo_kick_seat', ({ color } = {}) => {
      const code = socket.ludoRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.hostSocket !== socket) return;
      const c = Number(color);
      if (!Number.isInteger(c) || c < 0 || c > 3) return;
      const seat = room.seats[c];
      if (seat.type !== 'human' || seat.socket === room.hostSocket) return;
      const kicked = seat.socket;
      seat.type = 'empty';
      seat.socket = null;
      if (kicked) {
        kicked.ludoRoomCode = null;
        if (kicked.connected) {
          kicked.emit('ludo_room_closed', { message: 'Chủ phòng đã mời bạn ra khỏi phòng.' });
        }
        if (notifyFriendsPresence && kicked.user && kicked.user.id) notifyFriendsPresence(kicked.user.id);
      }
      emitRoomState(room);
    });

    socket.on('ludo_leave_room', () => {
      leaveRoom(socket, { notifyOther: true });
    });

    socket.on('ludo_start_room', () => {
      const code = socket.ludoRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.hostSocket !== socket) {
        socket.emit('ludo_error', { message: 'Chỉ chủ phòng mới có thể bắt đầu trận đấu.' });
        return;
      }
      const filled = room.seats.filter((s) => s.type !== 'empty');
      if (filled.length < 2) {
        socket.emit('ludo_error', { message: 'Cần ít nhất 2 ghế (người chơi hoặc Bot) để bắt đầu!' });
        return;
      }
      rooms.delete(code);
      for (const s of filled) {
        if (s.type === 'human' && s.socket) s.socket.ludoRoomCode = null;
      }
      const humanCount = filled.filter((s) => s.type === 'human').length;
      startMatchFromSeats(
        filled.map((s) => ({ color: s.color, type: s.type, socket: s.socket })),
        { isSoloVsBot: humanCount === 1 }
      );
    });

    // 3. Quick Matchmaking Queue (2P / 3P / 4P)
    socket.on('ludo_join_queue', ({ playerCount } = {}) => {
      const count = [2, 3, 4].includes(Number(playerCount)) ? Number(playerCount) : 2;
      if (socket.ludoMatchId && matches.has(socket.ludoMatchId)) {
        socket.emit('ludo_error', { message: 'Bạn đang ở trong một trận Cờ Cá Ngựa.' });
        return;
      }
      leaveRoom(socket, { notifyOther: true });
      removeFromQueues(socket);
      queues[count].push(socket);
      socket.emit('ludo_queue_joined', { playerCount: count, currentCount: queues[count].length });
      tryMatchQueue(count);
    });

    socket.on('ludo_leave_queue', () => {
      removeFromQueues(socket);
      socket.emit('ludo_queue_left');
    });

    // 4. In-Match Server-Authoritative Actions
    socket.on('ludo_roll', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const curColor = match.state.currentColor;
      const seat = match.seatsByColor.get(curColor);
      if (!seat || seat.isBot || seat.socket !== socket) return;
      performRoll(match, curColor, { auto: false });
    });

    socket.on('ludo_move', ({ matchId, pieceId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const curColor = match.state.currentColor;
      const seat = match.seatsByColor.get(curColor);
      if (!seat || seat.isBot || seat.socket !== socket) return;
      performMove(match, curColor, Number(pieceId), { auto: false });
    });

    socket.on('ludo_leave_match', ({ matchId } = {}) => {
      handlePlayerLeaveMatch(socket, matchId || socket.ludoMatchId);
    });

    // 5. Reconnect after page reload / drop
    socket.on('ludo_reconnect', ({ matchId, reconnectToken } = {}) => {
      const match = matches.get(String(matchId || '').trim());
      if (!match || match.ended) {
        socket.emit('ludo_reconnect_failed', { message: 'Trận đấu đã kết thúc hoặc không còn tồn tại.' });
        return;
      }

      let targetColor = null;
      for (const [color, seat] of match.seatsByColor.entries()) {
        if (seat.isBot) continue;
        const tokenMatch = reconnectToken && seat.reconnectToken && seat.reconnectToken === reconnectToken;
        const userMatch = socket.user && socket.user.id && seat.user && seat.user.id === socket.user.id;
        if (tokenMatch || userMatch) {
          targetColor = color;
          break;
        }
      }

      if (targetColor === null) {
        socket.emit('ludo_reconnect_failed', { message: 'Không khớp thông tin người chơi trong trận này.' });
        return;
      }

      const seat = match.seatsByColor.get(targetColor);
      seat.socket = socket;
      seat.disconnectedAt = null;
      socket.ludoMatchId = match.matchId;

      socket.emit('ludo_state_sync', buildSyncPayload(match, targetColor));
      broadcastEvent(match, 'ludo_player_status', {
        matchId: match.matchId,
        color: targetColor,
        online: true,
      });

      if (match.state.currentColor === targetColor && !match.transitioning) {
        scheduleCurrentPhase(match);
      }
    });

    socket.on('disconnect', () => {
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      if (socket.ludoMatchId) {
        const match = matches.get(socket.ludoMatchId);
        if (match && !match.ended) {
          for (const [color, seat] of match.seatsByColor.entries()) {
            if (!seat.isBot && seat.socket === socket) {
              seat.disconnectedAt = Date.now();
              broadcastEvent(match, 'ludo_player_status', {
                matchId: match.matchId,
                color,
                online: false,
              });
              // Check if any human is still connected; if none, keep briefly for reload reconnect
              const anyOnline = match.activeColors.some((c) => {
                const s = match.seatsByColor.get(c);
                return !s.isBot && s.socket && s.socket.connected;
              });
              if (anyOnline && match.state.currentColor === color && !match.transitioning) {
                scheduleCurrentPhase(match);
              } else if (!anyOnline) {
                // Schedule cleanup if nobody reconnects within retention window
                safeTimeout(() => {
                  const m = matches.get(match.matchId);
                  if (!m || m.ended) return;
                  const stillOffline = m.activeColors.every((c) => {
                    const s = m.seatsByColor.get(c);
                    return s.isBot || !s.socket || !s.socket.connected;
                  });
                  if (stillOffline) {
                    clearMatchTimers(m);
                    m.ended = true;
                    matches.delete(m.matchId);
                  }
                }, MATCH_RETENTION_MS);
              }
              break;
            }
          }
        }
      }
    });
  }

  function isInGame(socket) {
    return Boolean(socket && socket.ludoMatchId && matches.has(socket.ludoMatchId));
  }

  function isInRoom(socket) {
    return Boolean(socket && socket.ludoRoomCode && rooms.has(socket.ludoRoomCode));
  }

  return { registerSocket, isInGame, isInRoom };
}

module.exports = { attachLudo };
