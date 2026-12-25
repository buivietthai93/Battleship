'use strict';

const EventEmitter = require('events');
const test = require('node:test');
const assert = require('node:assert/strict');
const { attachSoloSudoku } = require('../server/soloSudoku');
const { loadPuzzleBank } = require('../server/sudoku');

function makeFakeSocket(id, username) {
  const incoming = new EventEmitter();
  const emitted = [];
  const socket = {
    id,
    connected: true,
    user: { id, username, avatar: null, wins: 0, losses: 0 },
    on(event, fn) {
      incoming.on(event, fn);
    },
    emit(event, payload) {
      emitted.push({ event, payload });
    },
    // Test helper to simulate client sending an event to server
    sendToServer(event, payload) {
      incoming.emit(event, payload);
    },
    emitted,
    lastEvent(name) {
      for (let i = emitted.length - 1; i >= 0; i--) {
        if (emitted[i].event === name) return emitted[i].payload;
      }
      return null;
    },
  };
  return socket;
}

test('Solo 1v1 Sudoku: 2 người chơi cùng 1 đề, sai lượt thứ 4 thua ngay, giải xong thắng ngay', async () => {
  const bank = loadPuzzleBank();
  const solo = attachSoloSudoku({
    publicPlayerInfo: (s) => ({ id: s.user.id, username: s.user.username, avatar: null }),
    notifyFriendsPresence: () => {},
  });

  const p1 = makeFakeSocket(1, 'PlayerOne');
  const p2 = makeFakeSocket(2, 'PlayerTwo');
  solo.registerSocket(p1);
  solo.registerSocket(p2);

  // 1. P1 creates private room at level 2, P2 joins, P1 starts
  p1.sendToServer('ssdk_create_room', { level: 2 });
  const roomState = p1.lastEvent('ssdk_room_state');
  assert.ok(roomState && roomState.code.length === 5);
  assert.equal(roomState.level, 2);

  p2.sendToServer('ssdk_join_room', { code: roomState.code });
  assert.equal(p2.lastEvent('ssdk_room_state').code, roomState.code);

  p1.sendToServer('ssdk_start_room');
  const start1 = p1.lastEvent('ssdk_match_start');
  const start2 = p2.lastEvent('ssdk_match_start');
  assert.ok(start1 && start2);

  // Both players receive the EXACT SAME puzzle & no solution leaked
  assert.equal(start1.matchId, start2.matchId);
  assert.equal(start1.puzzleId, start2.puzzleId);
  assert.deepEqual(start1.puzzle, start2.puzzle);
  assert.equal(start1.solution, undefined);
  assert.equal(start2.solution, undefined);
  assert.equal(start1.maxMistakes, 3);

  // Wait for 3s countdown to finish
  await new Promise((r) => setTimeout(r, 3050));

  const entry = bank.byId.get(start1.puzzleId);
  const emptyCells = [];
  for (let i = 0; i < 81; i++) {
    if (entry.puzzle[i] === 0) emptyCells.push(i);
  }

  // 2. P1 enters 1 correct cell -> P2 gets progressMask WITHOUT digits
  const c0 = emptyCells[0];
  p1.sendToServer('ssdk_move', { matchId: start1.matchId, cell: c0, digit: entry.solution[c0] });
  const resCorrect = p1.lastEvent('ssdk_move_result');
  assert.equal(resCorrect.correct, true);
  assert.equal(resCorrect.filledCorrect, 1);

  const oppUpd = p2.lastEvent('ssdk_opponent_update');
  assert.equal(oppUpd.filledCorrect, 1);
  assert.equal(oppUpd.mistakes, 0);
  assert.equal(oppUpd.progressMask[c0], '1');
  assert.equal(oppUpd.board, undefined, 'Không được gửi chữ số đáp án sang đối thủ');

  // 3. P1 makes 3 mistakes -> still playing; 4th mistake -> P1 LOSES, P2 WINS!
  const c1 = emptyCells[1];
  const wrongD = (entry.solution[c1] % 9) + 1;
  for (let m = 1; m <= 3; m++) {
    p1.sendToServer('ssdk_move', { matchId: start1.matchId, cell: c1, digit: wrongD });
    const r = p1.lastEvent('ssdk_move_result');
    assert.equal(r.correct, false);
    assert.equal(r.mistakes, m);
    assert.equal(r.failed, false);
    assert.equal(p1.lastEvent('ssdk_match_over'), null, `Lỗi ${m} chưa kết thúc trận`);
  }

  p1.sendToServer('ssdk_move', { matchId: start1.matchId, cell: c1, digit: wrongD });
  const r4 = p1.lastEvent('ssdk_move_result');
  assert.equal(r4.mistakes, 4);
  assert.equal(r4.failed, true);

  const over1 = p1.lastEvent('ssdk_match_over');
  const over2 = p2.lastEvent('ssdk_match_over');
  assert.equal(over1.outcome, 'lose');
  assert.equal(over1.reason, 'opponent_mistakes');
  assert.equal(over2.outcome, 'win');
  assert.equal(over2.reason, 'opponent_mistakes');

  // 4. Rematch starts a new shared puzzle; P2 solves all empty cells -> P2 WINS!
  p1.sendToServer('ssdk_request_rematch', { matchId: start1.matchId });
  p2.sendToServer('ssdk_respond_rematch', { matchId: start1.matchId, accept: true });
  const rm1 = p1.lastEvent('ssdk_match_start');
  const rm2 = p2.lastEvent('ssdk_match_start');
  assert.notEqual(rm1.matchId, start1.matchId);
  assert.equal(rm1.puzzleId, rm2.puzzleId);
  assert.deepEqual(rm1.puzzle, rm2.puzzle);

  await new Promise((r) => setTimeout(r, 3050));

  const rmEntry = bank.byId.get(rm1.puzzleId);
  for (let i = 0; i < 81; i++) {
    if (rmEntry.puzzle[i] === 0) {
      p2.sendToServer('ssdk_move', { matchId: rm2.matchId, cell: i, digit: rmEntry.solution[i] });
    }
  }

  const rmOver1 = p1.lastEvent('ssdk_match_over');
  const rmOver2 = p2.lastEvent('ssdk_match_over');
  assert.equal(rmOver2.outcome, 'win');
  assert.equal(rmOver2.reason, 'solved');
  assert.equal(rmOver1.outcome, 'lose');
  assert.equal(rmOver1.reason, 'solved');
});
