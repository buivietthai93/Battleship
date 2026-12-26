'use strict';

const EventEmitter = require('events');
const test = require('node:test');
const assert = require('node:assert/strict');
const { attachXiangqi } = require('../server/xiangqi');

function makeFakeSocket(id, username) {
  const incoming = new EventEmitter();
  const emitted = [];
  return {
    id: `sock_${id}`,
    connected: true,
    user: { id, username, avatar: null, xiangqiWins: 0, xiangqiLosses: 0, xiangqiDraws: 0 },
    on(ev, fn) { incoming.on(ev, fn); },
    emit(ev, payload) { emitted.push({ ev, payload }); },
    send(ev, payload) { incoming.emit(ev, payload); },
    emitted,
    last(name) {
      for (let i = emitted.length - 1; i >= 0; i--) {
        if (emitted[i].ev === name) return emitted[i].payload;
      }
      return null;
    },
  };
}

test('Xiangqi Server: Phòng 1v1, kiểm duyệt nước đi phía server, Xin hòa, và Reconnect không mất trận', () => {
  const xq = attachXiangqi({
    publicPlayerInfo: (s) => ({ id: s.user.id, username: s.user.username, avatar: null }),
    notifyFriendsPresence: () => {},
    db: null,
    timings: { aiDelayMs: 20, pvpDisconnectGraceMs: 5000, aiDisconnectGraceMs: 5000 },
  });

  const p1 = makeFakeSocket(301, 'KyThuDo');
  const p2 = makeFakeSocket(302, 'KyThuDen');
  xq.registerSocket(p1);
  xq.registerSocket(p2);

  // Create private room with 15 min clock
  p1.send('xiangqi_create_room', { minutes: 15 });
  const room1 = p1.last('xiangqi_room_state');
  assert.ok(room1 && room1.code.length === 5 && room1.minutes === 15);

  p2.send('xiangqi_join_room', { code: room1.code });
  assert.ok(p1.last('xiangqi_room_state').opponent);

  p1.send('xiangqi_start_room');
  const s1 = p1.last('xiangqi_match_start');
  const s2 = p2.last('xiangqi_match_start');
  assert.ok(s1 && s2 && s1.matchId === s2.matchId);
  assert.notEqual(s1.yourColor, s2.yourColor);
  assert.ok(s1.reconnectToken && s2.reconnectToken);

  const redSock = s1.yourColor === 'r' ? p1 : p2;
  const blackSock = s1.yourColor === 'b' ? p1 : p2;
  const redStart = s1.yourColor === 'r' ? s1 : s2;
  const blackStart = s1.yourColor === 'b' ? s1 : s2;

  // Out-of-turn move by Black must be rejected!
  blackSock.send('xiangqi_move', { matchId: s1.matchId, from: [2, 1], to: [2, 4] });
  assert.ok(blackSock.last('xiangqi_error'), 'Server phải từ chối nước đi sai lượt');

  // Illegal move by Red (moving Pawn backward) must be rejected!
  redSock.send('xiangqi_move', { matchId: s1.matchId, from: [6, 0], to: [7, 0] });
  assert.ok(redSock.last('xiangqi_error'), 'Server phải từ chối nước đi sai luật');

  // Valid Red opening: Pháo 2 bình 5 (7,7 -> 7,4)
  redSock.send('xiangqi_move', { matchId: s1.matchId, from: [7, 7], to: [7, 4] });
  const updR = redSock.last('xiangqi_state_update');
  const updB = blackSock.last('xiangqi_state_update');
  assert.ok(updR && updB);
  assert.equal(updR.turn, 'b');
  assert.equal(updB.yourTurn, true);
  assert.equal(updB.board[7][4], 'rC');
  assert.equal(updB.board[7][7], null);

  // Simulate Black page reload & reconnect
  blackSock.connected = false;
  blackSock.send('disconnect');
  const statusOffline = redSock.last('xiangqi_player_status');
  assert.ok(statusOffline && statusOffline.online === false);

  const blackReloaded = makeFakeSocket(blackSock.user.id, blackSock.user.username);
  xq.registerSocket(blackReloaded);
  blackReloaded.send('xiangqi_reconnect', {
    matchId: s1.matchId,
    reconnectToken: blackStart.reconnectToken,
  });

  const synced = blackReloaded.last('xiangqi_state_sync');
  assert.ok(synced, 'Phải khôi phục ván Cờ Tướng sau khi tải lại trang');
  assert.equal(synced.matchId, s1.matchId);
  assert.equal(synced.yourColor, 'b');
  assert.equal(synced.yourTurn, true);
  assert.equal(synced.board[7][4], 'rC');

  // Offer draw & accept
  blackReloaded.send('xiangqi_offer_draw', { matchId: s1.matchId });
  assert.ok(redSock.last('xiangqi_draw_offered'));
  redSock.send('xiangqi_respond_draw', { matchId: s1.matchId, accept: true });

  const overR = redSock.last('xiangqi_match_over');
  const overB = blackReloaded.last('xiangqi_match_over');
  assert.ok(overR && overB);
  assert.equal(overR.outcome, 'draw');
  assert.equal(overR.reason, 'draw_agreed');
  assert.equal(overB.outcome, 'draw');
  assert.equal(redStart.minutes, 15);
});

test('Xiangqi Server: Đấu với AI + Đi lại (Undo) và Ghép trận nhanh', async () => {
  const xq = attachXiangqi({
    publicPlayerInfo: (s) => ({ id: s.user.id, username: s.user.username, avatar: null }),
    notifyFriendsPresence: () => {},
    db: null,
    timings: { aiDelayMs: 25, pvpDisconnectGraceMs: 5000, aiDisconnectGraceMs: 5000 },
  });

  // 1. Play vs AI (Red) + move + wait AI reply + Undo
  const solo = makeFakeSocket(401, 'SoloXiangqi');
  xq.registerSocket(solo);
  solo.send('xiangqi_play_ai', { difficulty: 'easy', playerColor: 'r' });

  const start = solo.last('xiangqi_match_start');
  assert.ok(start && start.isBot === true && start.yourColor === 'r' && start.yourTurn === true);

  // Human plays Pháo 2 bình 5
  solo.send('xiangqi_move', { matchId: start.matchId, from: [7, 7], to: [7, 4] });
  await new Promise((r) => setTimeout(r, 140));

  const afterAI = solo.last('xiangqi_state_update');
  assert.ok(afterAI && afterAI.history.length === 2, 'AI phải tự đi đáp trả sau nước đi của người chơi');
  assert.equal(afterAI.yourTurn, true);
  assert.equal(afterAI.canUndo, true);

  // Undo reverts both AI's reply and Human's last move!
  solo.send('xiangqi_undo', { matchId: start.matchId });
  const undone = solo.last('xiangqi_state_update');
  assert.ok(undone && undone.undone === true);
  assert.equal(undone.history.length, 0);
  assert.equal(undone.board[7][7], 'rC');
  assert.equal(undone.board[7][4], null);
  assert.equal(undone.yourTurn, true);

  solo.send('xiangqi_leave_match', { matchId: start.matchId });

  // 2. Quick matchmaking queue (10 min)
  const q1 = makeFakeSocket(402, 'QueueRed');
  const q2 = makeFakeSocket(403, 'QueueBlack');
  xq.registerSocket(q1);
  xq.registerSocket(q2);

  q1.send('xiangqi_join_queue', { minutes: 10 });
  assert.ok(q1.last('xiangqi_queue_joined'));
  q2.send('xiangqi_join_queue', { minutes: 10 });

  const qs1 = q1.last('xiangqi_match_start');
  const qs2 = q2.last('xiangqi_match_start');
  assert.ok(qs1 && qs2 && qs1.matchId === qs2.matchId);

  q1.send('xiangqi_resign', { matchId: qs1.matchId });
  assert.equal(q2.last('xiangqi_match_over').outcome, 'win');
});
