'use strict';

// Real-time 1v1 Solo Sudoku matchmaking, private rooms, and match orchestration.
// Rules:
// - Both players receive the EXACT same verified 9x9 puzzle from the puzzle bank.
// - No hints allowed in Solo mode.
// - Maximum 3 mistakes allowed; the 4th mistake loses immediately!
// - First player to correctly complete all empty cells wins immediately!
// - Server never sends the solution to either client, and opponent progress
//   only reveals WHICH cells are solved (boolean mask), never the digits.

const crypto = require('crypto');
const { loadPuzzleBank } = require('./sudoku');

const COUNTDOWN_MS = 3000;
const MAX_MISTAKES = 3; // Sai tối đa 3 lượt — sai lượt thứ 4 thua ngay

function normalizeLevel(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 4 ? n : 1;
}

function attachSoloSudoku({ publicPlayerInfo, notifyFriendsPresence }) {
  const bank = loadPuzzleBank();
  const rooms = new Map(); // code -> { code, level, host: socket, guest: socket | null }
  const matches = new Map(); // matchId -> active match state
  const rematches = new Map(); // matchId -> { players: [s1, s2], level, pendingBy, timeout }
  const queues = {
    1: [],
    2: [],
    3: [],
    4: [],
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
    return 'ssdk_' + crypto.randomBytes(6).toString('hex');
  }

  function pickPuzzle(level, excludePuzzleId = null) {
    const pool = bank.byLevel[level] || bank.byLevel[1];
    if (!pool || !pool.length) return null;
    if (pool.length > 1 && excludePuzzleId) {
      const filtered = pool.filter((p) => p.id !== excludePuzzleId);
      return filtered[crypto.randomInt(0, filtered.length)];
    }
    return pool[crypto.randomInt(0, pool.length)];
  }

  function removeFromQueues(socket) {
    for (const lvl of [1, 2, 3, 4]) {
      queues[lvl] = queues[lvl].filter((s) => s !== socket);
    }
  }

  function emitRoomState(room) {
    if (room.host && room.host.connected) {
      room.host.emit('ssdk_room_state', {
        code: room.code,
        level: room.level,
        isHost: true,
        self: publicPlayerInfo(room.host),
        opponent: room.guest ? publicPlayerInfo(room.guest) : null,
      });
    }
    if (room.guest && room.guest.connected) {
      room.guest.emit('ssdk_room_state', {
        code: room.code,
        level: room.level,
        isHost: false,
        self: publicPlayerInfo(room.guest),
        opponent: publicPlayerInfo(room.host),
      });
    }
  }

  function leaveRoom(socket, { notifyOther = true } = {}) {
    const code = socket.ssdkRoomCode;
    if (!code) return;
    socket.ssdkRoomCode = null;
    const room = rooms.get(code);
    if (!room) return;

    if (room.host === socket) {
      rooms.delete(code);
      const guest = room.guest;
      room.guest = null;
      if (guest) {
        guest.ssdkRoomCode = null;
        if (notifyOther && guest.connected) {
          guest.emit('ssdk_room_closed', { message: 'Chủ phòng đã hủy phòng Solo Sudoku.' });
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
        room.host.emit('ssdk_notice', { message: `${socket.user.username} đã rời phòng Solo Sudoku.` });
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
        other.emit('ssdk_rematch_unavailable', { matchId, message: reason });
      }
      deleteRematch(matchId);
    }
  }

  function registerRematch(matchId, match) {
    const [p1, p2] = match.players;
    if (!p1 || !p2 || !p1.connected || !p2.connected) return;
    deleteRematch(matchId);
    const timeout = setTimeout(() => rematches.delete(matchId), 5 * 60 * 1000);
    if (timeout.unref) timeout.unref();
    rematches.set(matchId, {
      players: [p1, p2],
      level: match.level,
      lastPuzzleId: match.puzzleId,
      pendingBy: null,
      timeout,
    });
  }

  function buildProgressMask(givenPuzzle, solvedSet) {
    // 81-char string: '2' = given, '1' = correctly filled by player, '0' = empty
    let s = '';
    for (let i = 0; i < 81; i++) {
      if (givenPuzzle[i] !== 0) s += '2';
      else if (solvedSet.has(i)) s += '1';
      else s += '0';
    }
    return s;
  }

  function finishMatch(matchId, { winnerIdx, reason }) {
    const match = matches.get(matchId);
    if (!match || match.ended) return;
    match.ended = true;
    matches.delete(matchId);

    const elapsedMs = Math.max(0, Date.now() - match.startAt);
    const states = match.states;

    match.players.forEach((p, idx) => {
      if (p.ssdkMatchId === matchId) p.ssdkMatchId = null;
      const oppIdx = 1 - idx;
      let outcome = 'draw';
      if (winnerIdx === idx) outcome = 'win';
      else if (winnerIdx === oppIdx) outcome = 'lose';

      if (p.connected) {
        p.emit('ssdk_match_over', {
          matchId,
          puzzleId: match.puzzleId,
          level: match.level,
          outcome,
          reason,
          elapsedMs,
          totalEmpty: match.totalEmpty,
          maxMistakes: MAX_MISTAKES,
          self: {
            username: p.user.username,
            avatar: p.user.avatar || null,
            filledCorrect: states[idx].solvedCells.size,
            mistakes: states[idx].mistakes,
          },
          opponent: {
            username: match.players[oppIdx].user.username,
            avatar: match.players[oppIdx].user.avatar || null,
            filledCorrect: states[oppIdx].solvedCells.size,
            mistakes: states[oppIdx].mistakes,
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

  function startMatch(p1, p2, level, excludePuzzleId = null) {
    const cleanLevel = normalizeLevel(level);
    removeFromQueues(p1);
    removeFromQueues(p2);
    leaveRoom(p1, { notifyOther: false });
    leaveRoom(p2, { notifyOther: false });

    const entry = pickPuzzle(cleanLevel, excludePuzzleId);
    if (!entry) {
      p1.emit('ssdk_error', { message: 'Không tìm thấy đề Sudoku phù hợp.' });
      p2.emit('ssdk_error', { message: 'Không tìm thấy đề Sudoku phù hợp.' });
      return;
    }

    const matchId = makeMatchId();
    const totalEmpty = entry.puzzle.filter((v) => v === 0).length;
    const startAt = Date.now() + COUNTDOWN_MS;

    const match = {
      matchId,
      puzzleId: entry.id,
      level: entry.level,
      puzzle: entry.puzzle.slice(),
      solution: entry.solution.slice(),
      totalEmpty,
      players: [p1, p2],
      states: [
        { solvedCells: new Set(), mistakes: 0 },
        { solvedCells: new Set(), mistakes: 0 },
      ],
      startAt,
      ended: false,
    };

    matches.set(matchId, match);
    p1.ssdkMatchId = matchId;
    p2.ssdkMatchId = matchId;

    const initialMask = buildProgressMask(match.puzzle, new Set());

    [p1, p2].forEach((p, idx) => {
      const opp = idx === 0 ? p2 : p1;
      p.emit('ssdk_match_start', {
        matchId,
        puzzleId: match.puzzleId,
        level: match.level,
        puzzle: match.puzzle.slice(),
        totalEmpty: match.totalEmpty,
        maxMistakes: MAX_MISTAKES,
        countdownMs: COUNTDOWN_MS,
        initialOppMask: initialMask,
        self: publicPlayerInfo(p),
        opponent: publicPlayerInfo(opp),
      });
      if (notifyFriendsPresence && p.user && p.user.id) {
        notifyFriendsPresence(p.user.id);
      }
    });
  }

  function tryMatchQueue(level) {
    const q = queues[level];
    if (!q) return;
    while (q.length >= 2) {
      const p1 = q.shift();
      const p2 = q.shift();
      if (!p1.connected || !p2.connected || p1 === p2) {
        if (p1.connected) q.unshift(p1);
        else if (p2.connected) q.unshift(p2);
        continue;
      }
      startMatch(p1, p2, level);
    }
  }

  function registerSocket(socket) {
    socket.on('ssdk_create_room', ({ level } = {}) => {
      if (socket.ssdkMatchId && matches.has(socket.ssdkMatchId)) {
        socket.emit('ssdk_error', { message: 'Bạn đang ở trong một trận Solo Sudoku.' });
        return;
      }
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      const cleanLevel = normalizeLevel(level);
      const code = makeCode();
      const room = { code, level: cleanLevel, host: socket, guest: null };
      rooms.set(code, room);
      socket.ssdkRoomCode = code;

      emitRoomState(room);
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
    });

    socket.on('ssdk_set_level', ({ level } = {}) => {
      const code = socket.ssdkRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) {
        socket.emit('ssdk_error', { message: 'Chỉ chủ phòng mới có thể đổi độ khó.' });
        return;
      }
      room.level = normalizeLevel(level);
      emitRoomState(room);
    });

    socket.on('ssdk_join_room', ({ code } = {}) => {
      const normalized = String(code || '').trim().toUpperCase();
      const room = rooms.get(normalized);

      if (!room) {
        socket.emit('ssdk_error', { message: 'Không tìm thấy phòng Solo Sudoku với mã này.' });
        return;
      }
      if (room.host === socket) {
        socket.emit('ssdk_error', { message: 'Bạn đang là chủ phòng này rồi.' });
        return;
      }
      if (!room.host.connected) {
        rooms.delete(normalized);
        socket.emit('ssdk_error', { message: 'Chủ phòng đã rời đi.' });
        return;
      }
      if (room.guest && room.guest !== socket) {
        socket.emit('ssdk_error', { message: 'Phòng này đã đủ 2 người chơi.' });
        return;
      }
      if (socket.ssdkMatchId && matches.has(socket.ssdkMatchId)) {
        socket.emit('ssdk_error', { message: 'Bạn đang trong một trận Solo Sudoku khác.' });
        return;
      }

      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });

      room.guest = socket;
      socket.ssdkRoomCode = normalized;
      emitRoomState(room);
      room.host.emit('ssdk_notice', { message: `${socket.user.username} đã vào phòng Solo Sudoku!` });
      if (notifyFriendsPresence && socket.user && socket.user.id) notifyFriendsPresence(socket.user.id);
    });

    socket.on('ssdk_kick_guest', () => {
      const code = socket.ssdkRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket || !room.guest) return;
      const guest = room.guest;
      room.guest = null;
      guest.ssdkRoomCode = null;
      if (guest.connected) {
        guest.emit('ssdk_room_closed', { message: 'Chủ phòng đã mời bạn ra khỏi phòng.' });
      }
      emitRoomState(room);
      if (notifyFriendsPresence && guest.user && guest.user.id) notifyFriendsPresence(guest.user.id);
    });

    socket.on('ssdk_leave_room', () => {
      leaveRoom(socket, { notifyOther: true });
    });

    socket.on('ssdk_start_room', () => {
      const code = socket.ssdkRoomCode;
      if (!code) return;
      const room = rooms.get(code);
      if (!room || room.host !== socket) {
        socket.emit('ssdk_error', { message: 'Chỉ chủ phòng mới có thể bắt đầu trận đấu.' });
        return;
      }
      if (!room.guest || !room.guest.connected) {
        socket.emit('ssdk_error', { message: 'Cần đủ 2 người chơi trong phòng để bắt đầu.' });
        return;
      }

      rooms.delete(code);
      const { host, guest, level } = room;
      host.ssdkRoomCode = null;
      guest.ssdkRoomCode = null;
      startMatch(host, guest, level);
    });

    socket.on('ssdk_join_queue', ({ level } = {}) => {
      if (socket.ssdkMatchId && matches.has(socket.ssdkMatchId)) {
        socket.emit('ssdk_error', { message: 'Bạn đang trong một trận Solo Sudoku.' });
        return;
      }
      leaveRoom(socket, { notifyOther: true });
      removeFromQueues(socket);
      const cleanLevel = normalizeLevel(level);
      queues[cleanLevel].push(socket);
      socket.emit('ssdk_queue_joined', { level: cleanLevel });
      tryMatchQueue(cleanLevel);
    });

    socket.on('ssdk_leave_queue', () => {
      removeFromQueues(socket);
      socket.emit('ssdk_queue_left');
    });

    socket.on('ssdk_move', ({ matchId, cell, digit } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;

      // Ignore moves before countdown ends (small 300ms grace for network jitter)
      if (Date.now() + 300 < match.startAt) return;

      const c = Number(cell);
      const d = Number(digit);
      if (!Number.isInteger(c) || c < 0 || c > 80) return;
      if (!Number.isInteger(d) || d < 1 || d > 9) return;
      if (match.puzzle[c] !== 0) return;

      const st = match.states[idx];
      if (st.solvedCells.has(c)) return; // Already correctly solved

      const opp = match.players[1 - idx];
      const isCorrect = match.solution[c] === d;

      if (isCorrect) {
        st.solvedCells.add(c);
        const filledCorrect = st.solvedCells.size;

        socket.emit('ssdk_move_result', {
          matchId,
          cell: c,
          digit: d,
          correct: true,
          mistakes: st.mistakes,
          maxMistakes: MAX_MISTAKES,
          filledCorrect,
          totalEmpty: match.totalEmpty,
          failed: false,
        });

        if (opp && opp.connected) {
          opp.emit('ssdk_opponent_update', {
            matchId,
            filledCorrect,
            totalEmpty: match.totalEmpty,
            mistakes: st.mistakes,
            maxMistakes: MAX_MISTAKES,
            progressMask: buildProgressMask(match.puzzle, st.solvedCells),
          });
        }

        if (filledCorrect >= match.totalEmpty) {
          finishMatch(matchId, { winnerIdx: idx, reason: 'solved' });
        }
        return;
      }

      // Wrong digit!
      st.mistakes += 1;
      const failed = st.mistakes > MAX_MISTAKES; // 4th mistake = lose immediately!

      socket.emit('ssdk_move_result', {
        matchId,
        cell: c,
        digit: d,
        correct: false,
        mistakes: st.mistakes,
        maxMistakes: MAX_MISTAKES,
        filledCorrect: st.solvedCells.size,
        totalEmpty: match.totalEmpty,
        failed,
      });

      if (opp && opp.connected) {
        opp.emit('ssdk_opponent_update', {
          matchId,
          filledCorrect: st.solvedCells.size,
          totalEmpty: match.totalEmpty,
          mistakes: st.mistakes,
          maxMistakes: MAX_MISTAKES,
          progressMask: buildProgressMask(match.puzzle, st.solvedCells),
        });
      }

      if (failed) {
        finishMatch(matchId, { winnerIdx: 1 - idx, reason: 'opponent_mistakes' });
      }
    });

    socket.on('ssdk_surrender', ({ matchId } = {}) => {
      const match = matches.get(matchId);
      if (!match || match.ended) return;
      const idx = match.players.indexOf(socket);
      if (idx === -1) return;
      finishMatch(matchId, { winnerIdx: 1 - idx, reason: 'surrender' });
    });

    socket.on('ssdk_request_rematch', ({ matchId } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) {
        socket.emit('ssdk_rematch_unavailable', { matchId, message: 'Không thể tái đấu nữa.' });
        return;
      }
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const other = offer.players[1 - idx];
      if (!other || !other.connected) {
        deleteRematch(matchId);
        socket.emit('ssdk_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }

      if (offer.pendingBy === 1 - idx) {
        const { players, level, lastPuzzleId } = offer;
        deleteRematch(matchId);
        startMatch(players[0], players[1], level, lastPuzzleId);
        return;
      }

      offer.pendingBy = idx;
      socket.emit('ssdk_rematch_waiting', { matchId, opponent: other.user.username });
      other.emit('ssdk_rematch_invite', { matchId, fromUsername: socket.user.username });
    });

    socket.on('ssdk_respond_rematch', ({ matchId, accept } = {}) => {
      const offer = rematches.get(matchId);
      if (!offer) {
        socket.emit('ssdk_rematch_unavailable', { matchId, message: 'Lời mời tái đấu đã hết hạn.' });
        return;
      }
      const idx = offer.players.indexOf(socket);
      if (idx === -1) return;
      const other = offer.players[1 - idx];

      if (!accept) {
        offer.pendingBy = null;
        if (other && other.connected) {
          other.emit('ssdk_rematch_declined', { matchId, byUsername: socket.user.username });
        }
        return;
      }

      if (!other || !other.connected) {
        deleteRematch(matchId);
        socket.emit('ssdk_rematch_unavailable', { matchId, message: 'Đối thủ đã thoát.' });
        return;
      }

      const { players, level, lastPuzzleId } = offer;
      deleteRematch(matchId);
      startMatch(players[0], players[1], level, lastPuzzleId);
    });

    socket.on('disconnect', () => {
      removeFromQueues(socket);
      leaveRoom(socket, { notifyOther: true });
      clearRematchesForSocket(socket, `${socket.user.username} đã thoát.`);

      if (socket.ssdkMatchId) {
        const mid = socket.ssdkMatchId;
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
    return Boolean(socket && socket.ssdkMatchId && matches.has(socket.ssdkMatchId));
  }

  function isInRoom(socket) {
    return Boolean(socket && socket.ssdkRoomCode && rooms.has(socket.ssdkRoomCode));
  }

  return { registerSocket, isInGame, isInRoom };
}

module.exports = { attachSoloSudoku, MAX_MISTAKES };
