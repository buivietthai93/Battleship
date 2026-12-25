'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../server/ludoEngine');

const {
  START_POS,
  GATE_POS,
  createRng,
  createInitialState,
  getValidMoves,
  hasPlayerWon,
  rollDice,
  applyMove,
  chooseBotMove,
} = engine;

function placePiece(state, color, id, props) {
  const p = state.pieces.find((item) => item.color === color && item.id === id);
  assert.ok(p, `Piece ${color}:${id} not found`);
  Object.assign(p, props);
  return p;
}

test('Xuất chuồng: chỉ được xuất khi tung 1 hoặc 6; bị chặn nếu quân mình đứng ô xuất phát; đá nếu đối thủ đứng ô xuất phát', () => {
  const st = createInitialState([0, 2], 0);

  // Dice 2..5 cannot deploy from STABLE
  for (const d of [2, 3, 4, 5]) {
    assert.equal(getValidMoves(st, 0, d).length, 0, `Tung ${d} không được xuất chuồng`);
  }

  // Dice 1 and 6 CAN deploy all 4 pieces
  assert.equal(getValidMoves(st, 0, 1).length, 4);
  assert.equal(getValidMoves(st, 0, 6).length, 4);

  // Own piece on start square (0) blocks deploying other STABLE pieces
  placePiece(st, 0, 0, { state: 'TRACK', position: START_POS[0], stepsMoved: 0, homeStep: null });
  const movesBlocked = getValidMoves(st, 0, 6);
  assert.equal(movesBlocked.filter((m) => m.type === 'DEPLOY').length, 0);
  assert.equal(movesBlocked.length, 1);
  assert.equal(movesBlocked[0].pieceId, 0);

  // Opponent piece on Red's start square (0) -> Red can deploy and kick it back to STABLE!
  const st2 = createInitialState([0, 2], 0);
  placePiece(st2, 2, 0, { state: 'TRACK', position: START_POS[0], stepsMoved: 28, homeStep: null });
  const r = rollDice(st2, 6);
  assert.equal(r.ok, true);
  const deployMove = r.validMoves.find((m) => m.pieceId === 0);
  assert.equal(deployMove.type, 'DEPLOY');
  assert.deepEqual(deployMove.captured, { color: 2, pieceId: 0, stepsMoved: 28 });

  const applied = applyMove(r.state, 0);
  assert.equal(applied.ok, true);
  assert.ok(applied.captured);
  const kicked = applied.state.pieces.find((p) => p.color === 2 && p.id === 0);
  assert.equal(kicked.state, 'STABLE');
  assert.equal(kicked.position, null);
});

test('Luật cản: không được nhảy qua đầu quân mình hoặc quân đối thủ trên đường chính và trong chuồng', () => {
  const st = createInitialState([0, 1], 0);
  // Red piece 0 at pos 5; opponent Yellow piece 0 at pos 7
  placePiece(st, 0, 0, { state: 'TRACK', position: 5, stepsMoved: 5, homeStep: null });
  placePiece(st, 1, 0, { state: 'TRACK', position: 7, stepsMoved: 49, homeStep: null });

  // Dice 2 lands exactly on pos 7 -> valid capture!
  const m2 = getValidMoves(st, 0, 2);
  assert.equal(m2.length, 1);
  assert.equal(m2[0].toPosition, 7);
  assert.ok(m2[0].captured);

  // Dice 3 tries to jump over pos 7 to pos 8 -> BLOCKED!
  assert.equal(getValidMoves(st, 0, 3).length, 0);

  // Own piece blocking on main track: Red piece 1 at pos 6 blocks Red piece 0 from rolling 2..6
  placePiece(st, 0, 1, { state: 'TRACK', position: 6, stepsMoved: 6, homeStep: null });
  const mRed0 = getValidMoves(st, 0, 4).filter((m) => m.pieceId === 0);
  assert.equal(mRed0.length, 0, 'Quân 0 không được nhảy qua quân mình ở ô 6');

  // Blocking inside HOME column: Red piece 2 at homeStep 2, Red piece 3 at homeStep 4
  const stHome = createInitialState([0, 1], 0);
  placePiece(stHome, 0, 2, { state: 'HOME', position: null, stepsMoved: 55, homeStep: 2 });
  placePiece(stHome, 0, 3, { state: 'HOME', position: null, stepsMoved: 55, homeStep: 4 });

  // Piece 2 rolling 2 -> lands on occupied step 4 -> invalid
  assert.equal(getValidMoves(stHome, 0, 2).filter((m) => m.pieceId === 2).length, 0);
  // Piece 2 rolling 3 -> jumps over step 4 to step 5 -> BLOCKED!
  assert.equal(getValidMoves(stHome, 0, 3).filter((m) => m.pieceId === 2).length, 0);
  // Piece 2 rolling 1 -> step 3 -> valid!
  const validH = getValidMoves(stHome, 0, 1).filter((m) => m.pieceId === 2);
  assert.equal(validH.length, 1);
  assert.equal(validH[0].toHomeStep, 3);
});

test('Luật vào chuồng & lên bậc 1..6: không chạy lố bậc 6 và không nhảy qua quân chắn trước cửa chuồng', () => {
  const st = createInitialState([0, 1], 0);
  // Red piece 0 at stepsMoved=53 (pos 53), gate is 55
  placePiece(st, 0, 0, { state: 'TRACK', position: 53, stepsMoved: 53, homeStep: null });

  // Dice 2 -> pos 55 (gate, still TRACK)
  const m2 = getValidMoves(st, 0, 2);
  assert.equal(m2[0].toState, 'TRACK');
  assert.equal(m2[0].toPosition, GATE_POS[0]);

  // Dice 3 -> stepsMoved+dice = 56 -> homeStep 1!
  const m3 = getValidMoves(st, 0, 3);
  assert.equal(m3[0].toState, 'HOME');
  assert.equal(m3[0].toHomeStep, 1);

  // Dice 6 -> stepsMoved+dice = 59 -> homeStep 4!
  const m6 = getValidMoves(st, 0, 6);
  assert.equal(m6[0].toState, 'HOME');
  assert.equal(m6[0].toHomeStep, 4);

  // Opponent standing on gate pos 55 blocks Red piece 0 from entering home on dice 3..6
  placePiece(st, 1, 0, { state: 'TRACK', position: 55, stepsMoved: 41, homeStep: null });
  assert.equal(getValidMoves(st, 0, 4).filter((m) => m.pieceId === 0).length, 0);

  // Cannot overshoot step 6
  const stTop = createInitialState([0, 1], 0);
  placePiece(stTop, 0, 0, { state: 'HOME', position: null, stepsMoved: 55, homeStep: 5 });
  assert.equal(getValidMoves(stTop, 0, 2).filter((m) => m.pieceId === 0).length, 0, 'Đang ở bậc 5 tung 2 không được lố bậc 6');
  const step6Moves = getValidMoves(stTop, 0, 1).filter((m) => m.pieceId === 0);
  assert.equal(step6Moves.length, 1);
  assert.equal(step6Moves[0].toHomeStep, 6);
});

test('Luật thêm lượt khi tung 1/6 và mất lượt ở lần tung 1/6 thứ 3 liên tiếp', () => {
  let st = createInitialState([0, 2], 0);

  // Roll #1: 6 -> deploy piece 0 -> keeps turn (bonusStreak = 1)
  let r1 = rollDice(st, 6);
  assert.equal(r1.tripleBonusForfeit, false);
  let a1 = applyMove(r1.state, 0);
  assert.equal(a1.extraTurn, true);
  assert.equal(a1.state.currentColor, 0);
  assert.equal(a1.state.bonusStreak, 1);

  // Roll #2: 1 -> advance piece 0 -> keeps turn (bonusStreak = 2)
  let r2 = rollDice(a1.state, 1);
  assert.equal(r2.tripleBonusForfeit, false);
  let a2 = applyMove(r2.state, 0);
  assert.equal(a2.extraTurn, true);
  assert.equal(a2.state.currentColor, 0);
  assert.equal(a2.state.bonusStreak, 2);

  // Roll #3: 6 (3rd consecutive 1/6!) -> forfeits turn to player 2!
  let r3 = rollDice(a2.state, 6);
  assert.equal(r3.tripleBonusForfeit, true);
  assert.equal(r3.turnPassed, true);
  assert.equal(r3.state.currentColor, 2);
  assert.equal(r3.state.bonusStreak, 0);
  assert.equal(r3.state.phase, 'ROLL');
});

test('Điều kiện thắng: đủ 4 quân ở bậc 3, 4, 5, 6 trong chuồng thắng ngay lập tức', () => {
  const st = createInitialState([0, 2], 0);
  placePiece(st, 0, 0, { state: 'HOME', position: null, stepsMoved: 55, homeStep: 6 });
  placePiece(st, 0, 1, { state: 'HOME', position: null, stepsMoved: 55, homeStep: 5 });
  placePiece(st, 0, 2, { state: 'HOME', position: null, stepsMoved: 55, homeStep: 4 });
  placePiece(st, 0, 3, { state: 'HOME', position: null, stepsMoved: 55, homeStep: 1 });

  assert.equal(hasPlayerWon(st, 0), false);

  const r = rollDice(st, 2);
  assert.equal(r.ok, true);
  const a = applyMove(r.state, 3);
  assert.equal(a.ok, true);
  assert.equal(a.winner, 0);
  assert.equal(a.state.phase, 'FINISHED');
  assert.equal(hasPlayerWon(a.state, 0), true);
});

test('Bot AI ưu tiên đúng thứ tự: vào/lên chuồng > đá đối thủ > xuất chuồng > chạy thoát > dẫn đầu', () => {
  const st = createInitialState([0, 2], 0);
  placePiece(st, 0, 0, { state: 'TRACK', position: 54, stepsMoved: 54, homeStep: null }); // can enter home on dice 6 -> step 5
  placePiece(st, 0, 1, { state: 'TRACK', position: 10, stepsMoved: 10, homeStep: null });
  placePiece(st, 2, 0, { state: 'TRACK', position: 16, stepsMoved: 44, homeStep: null }); // capturable by piece 1 on dice 6

  const moves = getValidMoves(st, 0, 6);
  const picked = chooseBotMove(st, 0, moves);
  assert.equal(picked.pieceId, 0, 'Ưu tiên #1 phải là vào chuồng');

  // Without home move, Bot must prioritize capturing opponent over deploying from STABLE
  const st2 = createInitialState([0, 2], 0);
  placePiece(st2, 0, 1, { state: 'TRACK', position: 10, stepsMoved: 10, homeStep: null });
  placePiece(st2, 2, 0, { state: 'TRACK', position: 16, stepsMoved: 44, homeStep: null });
  const moves2 = getValidMoves(st2, 0, 6);
  const picked2 = chooseBotMove(st2, 0, moves2);
  assert.equal(picked2.pieceId, 1, 'Ưu tiên #2 phải đá quân đối thủ trước xuất chuồng');

  // Priority #4: Escape danger from opponent right behind over advancing safe leading horse
  const st3 = createInitialState([0, 2], 0);
  placePiece(st3, 0, 0, { state: 'TRACK', position: 40, stepsMoved: 40, homeStep: null }); // Safe leader
  placePiece(st3, 0, 1, { state: 'TRACK', position: 12, stepsMoved: 12, homeStep: null }); // Threatened by Green at pos 10
  placePiece(st3, 2, 0, { state: 'TRACK', position: 10, stepsMoved: 38, homeStep: null }); // 2 squares behind Red piece 1
  const moves3 = getValidMoves(st3, 0, 5); // Moves piece 1 to pos 17 (out of range 7 > 6!)
  const picked3 = chooseBotMove(st3, 0, moves3);
  assert.equal(picked3.pieceId, 1, 'Ưu tiên #4 phải chạy thoát quân đang bị đe dọa phía sau');

  // Priority #5: With no threat/capture/home/deploy, advance leading horse closest to gate
  const st4 = createInitialState([0, 2], 0);
  placePiece(st4, 0, 0, { state: 'TRACK', position: 42, stepsMoved: 42, homeStep: null });
  placePiece(st4, 0, 1, { state: 'TRACK', position: 15, stepsMoved: 15, homeStep: null });
  const moves4 = getValidMoves(st4, 0, 3);
  const picked4 = chooseBotMove(st4, 0, moves4);
  assert.equal(picked4.pieceId, 0, 'Ưu tiên #5 phải đẩy quân đang dẫn đầu tiến gần cửa chuồng');
});

test('Mô phỏng 25 ván Bot vs Bot trọn vẹn (2, 3 và 4 người): 100% kết thúc hợp lệ, không kẹt vòng lặp', () => {
  const configs = [
    [0, 2],
    [0, 1, 2],
    [0, 1, 2, 3],
  ];
  const GAMES = 25;
  let totalTurns = 0;

  for (let g = 0; g < GAMES; g++) {
    const rng = createRng(1000 + g * 97);
    const colors = configs[g % configs.length];
    let state = createInitialState(colors, colors[0]);
    let steps = 0;
    const MAX_STEPS = 8000;

    while (state.phase !== 'FINISHED' && steps < MAX_STEPS) {
      steps++;
      const d = Math.floor(rng() * 6) + 1;
      const rolled = rollDice(state, d);
      assert.equal(rolled.ok, true, `Game ${g} step ${steps}: roll failed`);
      state = rolled.state;

      if (state.phase === 'MOVE') {
        const move = chooseBotMove(state, state.currentColor, rolled.validMoves);
        assert.ok(move, `Game ${g} step ${steps}: bot returned no move`);
        const moved = applyMove(state, move.pieceId);
        assert.equal(moved.ok, true, `Game ${g} step ${steps}: applyMove failed`);
        state = moved.state;
      }

      // Invariant check: no two pieces share a track square or home step
      const trackSeen = new Set();
      const homeSeen = new Set();
      for (const p of state.pieces) {
        if (p.state === 'TRACK') {
          assert.ok(!trackSeen.has(p.position), `Game ${g}: duplicate piece on track ${p.position}`);
          trackSeen.add(p.position);
        } else if (p.state === 'HOME') {
          const hk = `${p.color}:${p.homeStep}`;
          assert.ok(!homeSeen.has(hk), `Game ${g}: duplicate piece on home ${hk}`);
          homeSeen.add(hk);
        }
      }
    }

    assert.equal(state.phase, 'FINISHED', `Game ${g} (${colors.length}P) không kết thúc sau ${MAX_STEPS} lượt`);
    assert.ok(colors.includes(state.winner), `Game ${g}: winner không hợp lệ`);
    assert.equal(hasPlayerWon(state, state.winner), true);
    totalTurns += steps;
  }

  console.log(`[LUDO SIM] ${GAMES} ván Bot vs Bot (2P/3P/4P) hoàn tất 100%, trung bình ${Math.round(totalTurns / GAMES)} lượt tung/ván`);
});
