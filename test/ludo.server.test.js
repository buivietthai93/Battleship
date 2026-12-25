'use strict';

const EventEmitter = require('events');
const test = require('node:test');
const assert = require('node:assert/strict');
const { attachLudo } = require('../server/ludo');

function makeFakeSocket(id, username) {
  const incoming = new EventEmitter();
  const emitted = [];
  return {
    id: `sock_${id}`,
    connected: true,
    user: { id, username, avatar: null, wins: 0, losses: 0, ludoWins: 0, ludoLosses: 0 },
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

test('Ludo Server: Phòng 2–4 người + thêm/bớt Bot, tự động tung, và Reconnect sau rớt mạng', async () => {
  const ludo = attachLudo({
    publicPlayerInfo: (s) => ({ id: s.user.id, username: s.user.username, avatar: null }),
    notifyFriendsPresence: () => {},
    db: null,
    timings: { turnMs: 250, noMoveMs: 60, singleMoveMs: 40, botRollMs: 40, botMoveMs: 40, dcAutoMs: 100 },
  });

  const p1 = makeFakeSocket(101, 'HostRed');
  const p2 = makeFakeSocket(102, 'FriendGreen');
  ludo.registerSocket(p1);
  ludo.registerSocket(p2);

  // Create room, add a Bot on Yellow (1), P2 joins Green (2), start 3P match!
  p1.send('ludo_create_room');
  const room = p1.last('ludo_room_state');
  assert.ok(room && room.code.length === 5);

  p1.send('ludo_toggle_bot', { color: 1 });
  p2.send('ludo_join_room', { code: room.code });
  const room3 = p1.last('ludo_room_state');
  assert.equal(room3.readyCount, 3);
  assert.equal(room3.seats[1].type, 'bot');
  assert.equal(room3.seats[2].type, 'human');

  p1.send('ludo_start_room');
  const s1 = p1.last('ludo_match_start');
  const s2 = p2.last('ludo_match_start');
  assert.ok(s1 && s2);
  assert.equal(s1.matchId, s2.matchId);
  assert.equal(s1.myColor, 0);
  assert.equal(s2.myColor, 2);
  assert.equal(s1.players.length, 3);
  assert.ok(s1.reconnectToken);

  // P1 rolls dice (server generates 1..6)
  p1.send('ludo_roll', { matchId: s1.matchId });
  const rolled = p1.last('ludo_dice_rolled');
  assert.ok(rolled && rolled.dice >= 1 && rolled.dice <= 6);

  // Simulate P2 reload & reconnect on a brand-new socket with reconnectToken
  p2.connected = false;
  p2.send('disconnect');

  const p2Reloaded = makeFakeSocket(102, 'FriendGreen');
  ludo.registerSocket(p2Reloaded);
  p2Reloaded.send('ludo_reconnect', { matchId: s2.matchId, reconnectToken: s2.reconnectToken });

  const synced = p2Reloaded.last('ludo_state_sync');
  assert.ok(synced, 'Phải khôi phục được trạng thái ván đấu sau khi tải lại trang');
  assert.equal(synced.matchId, s2.matchId);
  assert.equal(synced.myColor, 2);

  // Cleanly leave match
  p1.send('ludo_leave_match', { matchId: s1.matchId });
  p2Reloaded.send('ludo_leave_match', { matchId: s2.matchId });
});

test('Ludo Server: Solo vs Bot, ghép trận nhanh, chống spam tung xúc xắc khi qua lượt, và timer tự động đi', async () => {
  const ludo = attachLudo({
    publicPlayerInfo: (s) => ({ id: s.user.id, username: s.user.username, avatar: null }),
    notifyFriendsPresence: () => {},
    db: null,
    timings: { turnMs: 120, noMoveMs: 60, singleMoveMs: 30, botRollMs: 30, botMoveMs: 30, dcAutoMs: 60 },
  });

  // 1. Solo vs Bot (3P) starts immediately and auto-plays when human times out
  const solo = makeFakeSocket(201, 'SoloTester');
  ludo.registerSocket(solo);
  solo.send('ludo_play_ai', { playerCount: 3 });

  const startSolo = solo.last('ludo_match_start');
  assert.ok(startSolo);
  assert.equal(startSolo.isSoloVsBot, true);
  assert.equal(startSolo.players.length, 3);
  assert.equal(startSolo.myColor, 0);

  // Wait for turn timeout (120ms) + bot turns -> verify server auto-rolls and advances without stalling
  await new Promise((r) => setTimeout(r, 320));
  const rollEvents = solo.emitted.filter((e) => e.ev === 'ludo_dice_rolled');
  assert.ok(rollEvents.length >= 2, `Server phải tự tung khi hết giờ và Bot tự đánh tiếp (got ${rollEvents.length})`);
  solo.send('ludo_leave_match', { matchId: startSolo.matchId });

  // 2. Quick matchmaking 2P + anti-double-roll during transitioning window
  const q1 = makeFakeSocket(202, 'QuickA');
  const q2 = makeFakeSocket(203, 'QuickB');
  ludo.registerSocket(q1);
  ludo.registerSocket(q2);

  q1.send('ludo_join_queue', { playerCount: 2 });
  assert.ok(q1.last('ludo_queue_joined'));
  q2.send('ludo_join_queue', { playerCount: 2 });

  const qs1 = q1.last('ludo_match_start');
  const qs2 = q2.last('ludo_match_start');
  assert.ok(qs1 && qs2 && qs1.matchId === qs2.matchId);
  assert.equal(qs1.myColor, 0);
  assert.equal(qs2.myColor, 2);

  // Spam ludo_roll 5 times immediately -> server must process only ONE roll!
  for (let i = 0; i < 5; i++) {
    q1.send('ludo_roll', { matchId: qs1.matchId });
  }
  const q1Rolls = q1.emitted.filter((e) => e.ev === 'ludo_dice_rolled');
  assert.equal(q1Rolls.length, 1, 'Không được chấp nhận spam tung xúc xắc nhiều lần trong cùng 1 pha/transition');

  // Wrong player trying to roll out of turn must be ignored
  q2.send('ludo_roll', { matchId: qs2.matchId });
  assert.equal(q1.emitted.filter((e) => e.ev === 'ludo_dice_rolled').length, 1);

  q1.send('ludo_leave_match', { matchId: qs1.matchId });
});
