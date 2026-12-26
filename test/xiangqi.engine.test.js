'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createInitialState,
  createEmptyBoard,
  createCustomState,
  getLegalMoves,
  makeMove,
  evaluateGameStatus,
  areGeneralsFacing,
  isInCheck,
  chooseAIMove,
} = require('../server/xiangqiEngine');

function movesFrom(state, r, c) {
  return getLegalMoves(state)
    .filter((m) => m.from[0] === r && m.from[1] === c)
    .map((m) => `${m.to[0]},${m.to[1]}`)
    .sort();
}

test('Trạng thái khởi đầu Cờ Tướng: 32 quân đúng vị trí, Đỏ đi trước, chính xác 44 nước mở màn (Perft 1)', () => {
  const st = createInitialState();
  assert.equal(st.turn, 'r');
  assert.equal(st.board.length, 10);
  assert.equal(st.board[0].length, 9);

  let count = 0;
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      if (st.board[r][c]) count++;
    }
  }
  assert.equal(count, 32);
  assert.equal(st.board[0][4], 'bK');
  assert.equal(st.board[9][4], 'rK');
  assert.equal(st.board[2][1], 'bC');
  assert.equal(st.board[7][7], 'rC');

  const openingMoves = getLegalMoves(st);
  assert.equal(openingMoves.length, 44, 'Chuẩn Cờ Tướng luôn có đúng 44 nước hợp lệ ở lượt đầu tiên');
});

test('Luật Tướng (帥/將) & Sĩ (仕/士): đi đúng hướng và không được ra khỏi Cung', () => {
  const board = createEmptyBoard();
  board[0][3] = 'bK';
  board[8][4] = 'rK'; // Center of Red palace (cols 3..5, rows 7..9)
  board[9][3] = 'rA'; // Bottom-left corner of Red palace
  board[8][5] = 'bP'; // Enemy piece adjacent to Red King inside palace

  const st = createCustomState(board, 'r');
  // Red King at (8,4) can go up (7,4), down (9,4), left (8,3)? Wait: (8,3) faces bK at (0,3) -> ILLEGAL!
  // And right (8,5) captures bP!
  assert.deepEqual(movesFrom(st, 8, 4), ['7,4', '8,5', '9,4']);

  // Red Advisor at (9,3) can only move diagonally inside palace to (8,4), which is occupied by rK -> 0 moves
  assert.deepEqual(movesFrom(st, 9, 3), []);

  // Move Red King away from (8,4) to (9,4); now Advisor at (9,3) can ONLY go to (8,4)
  const board2 = createEmptyBoard();
  board2[0][5] = 'bK';
  board2[9][4] = 'rK';
  board2[8][4] = 'rA';
  const st2 = createCustomState(board2, 'r');
  assert.deepEqual(movesFrom(st2, 8, 4), ['7,3', '7,5', '9,3', '9,5']);
});

test('Luật Tượng (相/象): đi chéo 2 ô, không được qua sông, và bị cản khi chẹt mắt Tượng', () => {
  const board = createEmptyBoard();
  board[0][3] = 'bK';
  board[9][4] = 'rK';
  board[5][2] = 'rE'; // Red Elephant right at river edge (row 5)
  board[6][3] = 'rP'; // Blocks bottom-right eye (6,3) -> cannot jump to (7,4)

  const st = createCustomState(board, 'r');
  // Cannot cross river to (3,0) or (3,4); bottom-right (7,4) blocked by eye (6,3); ONLY (7,0) legal!
  assert.deepEqual(movesFrom(st, 5, 2), ['7,0']);

  // Black Elephant at river edge (4,6) with eye (3,5) blocked by enemy piece
  const boardB = createEmptyBoard();
  boardB[0][4] = 'bK';
  boardB[9][3] = 'rK';
  boardB[4][6] = 'bE';
  boardB[3][5] = 'rP'; // Enemy blocks eye (3,5) -> cannot jump to (2,4)
  const stB = createCustomState(boardB, 'b');
  assert.deepEqual(movesFrom(stB, 4, 6), ['2,8']);
});

test('Luật Mã (傌/馬): đi chữ Nhật và bị cản chân Mã ở cả 4 hướng', () => {
  const board = createEmptyBoard();
  board[0][3] = 'bK';
  board[9][5] = 'rK';
  board[5][4] = 'rH'; // Center of board -> normally 8 moves
  let st = createCustomState(board, 'r');
  assert.equal(movesFrom(st, 5, 4).length, 8);

  // Block top leg (4,4) and right leg (5,5) -> removes 4 moves, leaves 4
  board[4][4] = 'rP';
  board[5][5] = 'bP';
  st = createCustomState(board, 'r');
  assert.deepEqual(movesFrom(st, 5, 4), ['4,2', '6,2', '7,3', '7,5']);
});

test('Luật Xe (俥/車) & Pháo (炮/砲): Xe không nhảy qua quân; Pháo ăn quân bắt buộc đúng 1 ngòi', () => {
  const board = createEmptyBoard();
  board[0][3] = 'bK';
  board[9][5] = 'rK';
  board[5][4] = 'rC'; // Red Cannon
  board[5][2] = 'bP'; // Direct enemy on left (NO screen -> CANNOT capture!)
  board[5][6] = 'rP'; // Friendly screen on right
  board[5][8] = 'bR'; // Enemy behind 1 screen -> CAN capture!
  board[3][4] = 'bP'; // Enemy screen above
  board[2][4] = 'rP'; // Friendly behind screen (blocks!)
  board[1][4] = 'bR'; // Enemy behind 2 screens -> CANNOT capture!

  const st = createCustomState(board, 'r');
  const cannonTargets = movesFrom(st, 5, 4);

  assert.ok(!cannonTargets.includes('5,2'), 'Pháo không có ngòi không được ăn quân trực tiếp');
  assert.ok(cannonTargets.includes('5,3'), 'Pháo được trượt vào ô trống');
  assert.ok(cannonTargets.includes('5,5'), 'Pháo được trượt vào ô trống trước ngòi');
  assert.ok(cannonTargets.includes('5,8'), 'Pháo phải ăn được quân địch qua đúng 1 ngòi');
  assert.ok(!cannonTargets.includes('1,4'), 'Pháo không được nhảy qua 2 ngòi');

  // Test Rook on same setup: can capture direct enemy at (5,2), blocked by friendly at (5,6)
  board[5][4] = 'rR';
  const stR = createCustomState(board, 'r');
  const rookTargets = movesFrom(stR, 5, 4);
  assert.ok(rookTargets.includes('5,2'), 'Xe phải ăn được quân địch đầu tiên trên đường thẳng');
  assert.ok(!rookTargets.includes('5,1'), 'Xe không được nhảy qua quân');
  assert.ok(!rookTargets.includes('5,6'), 'Xe không được ăn quân mình');
  assert.ok(!rookTargets.includes('5,8'), 'Xe không được nhảy qua quân mình');
});

test('Luật Tốt / Binh (兵/卒): chưa qua sông chỉ đi thẳng; qua sông đi thẳng hoặc ngang, không đi lùi', () => {
  const board = createEmptyBoard();
  board[0][3] = 'bK';
  board[9][5] = 'rK';
  board[6][4] = 'rP'; // Red pawn before river -> ONLY forward (5,4)
  board[4][4] = 'rP'; // Red pawn across river -> forward (3,4), left (4,3), right (4,5); NO backward (5,4)
  const stR = createCustomState(board, 'r');
  assert.deepEqual(movesFrom(stR, 6, 4), ['5,4']);
  assert.deepEqual(movesFrom(stR, 4, 4), ['3,4', '4,3', '4,5']);

  // Black pawns
  const boardB = createEmptyBoard();
  boardB[0][3] = 'bK';
  boardB[9][5] = 'rK';
  boardB[3][4] = 'bP'; // Black pawn before river -> ONLY forward (4,4)
  boardB[5][4] = 'bP'; // Black pawn across river -> forward (6,4), left (5,3), right (5,5); NO backward (4,4)
  const stB = createCustomState(boardB, 'b');
  assert.deepEqual(movesFrom(stB, 3, 4), ['4,4']);
  assert.deepEqual(movesFrom(stB, 5, 4), ['5,3', '5,5', '6,4']);
});

test('Luật Lộ mặt Tướng (Flying General): từ chối nước đi để 2 Tướng nhìn nhau trực tiếp', () => {
  const board = createEmptyBoard();
  board[0][4] = 'bK';
  board[9][4] = 'rK';
  board[5][4] = 'rR'; // The ONLY piece standing between the two Generals

  assert.equal(areGeneralsFacing(board), false);

  const st = createCustomState(board, 'r');
  const rookTargets = movesFrom(st, 5, 4);
  // Rook MUST stay on column 4; moving horizontally to col 3 or col 5 exposes Flying General!
  assert.ok(!rookTargets.includes('5,3'), 'Không được dời quân chắn duy nhất gây lộ mặt Tướng');
  assert.ok(!rookTargets.includes('5,5'), 'Không được dời quân chắn duy nhất gây lộ mặt Tướng');
  assert.ok(rookTargets.includes('4,4'), 'Được phép di chuyển dọc trên cùng cột để tiếp tục che mặt Tướng');

  // Attempting to force the illegal move via makeMove must return null
  assert.equal(makeMove(st, [5, 4], [5, 3]), null);

  // Also test King moving directly into open column facing enemy King
  const board2 = createEmptyBoard();
  board2[0][3] = 'bK';
  board2[9][4] = 'rK';
  const st2 = createCustomState(board2, 'r');
  assert.ok(!movesFrom(st2, 9, 4).includes('9,3'), 'Tướng không được tự bước sang cột nhìn thẳng Tướng đối phương');
});

test('Luật tự sát & bị chiếu: không cho phép đi nước để Tướng bị chiếu', () => {
  const board = createEmptyBoard();
  board[0][3] = 'bK';
  board[9][4] = 'rK';
  board[9][8] = 'bR'; // Black Rook attacking Red King along row 9!
  board[7][6] = 'rR'; // Red Rook can block at (9,6)
  board[6][0] = 'rP'; // Irrelevant pawn

  const st = createCustomState(board, 'r');
  assert.equal(isInCheck(board, 'r'), true);

  // Irrelevant pawn cannot move while King is in check
  assert.deepEqual(movesFrom(st, 6, 0), []);
  // Red Rook can ONLY block check along row 9 at (9,6)
  assert.deepEqual(movesFrom(st, 7, 6), ['9,6']);
  // Red King can escape up to (8,4), cannot stay on row 9 (9,5) or face bK at (9,3)
  assert.deepEqual(movesFrom(st, 9, 4), ['8,4']);
});

test('Chiếu bí (Checkmate) & Hết nước đi (Stalemate / Khốn bí): đều xử THUA ngay lập tức theo luật Cờ Tướng', () => {
  // 1. Checkmate (Double Rook mate on rows 8 & 9 while Black King at (0,4) faces Red King? Let's place clean mate on Black King)
  const cmBoard = createEmptyBoard();
  cmBoard[0][4] = 'bK';
  cmBoard[0][8] = 'rR'; // Checks bK along row 0
  cmBoard[1][7] = 'rR'; // Cuts off row 1
  cmBoard[9][3] = 'rK';
  const cmState = createCustomState(cmBoard, 'b');
  const cmStatus = evaluateGameStatus(cmState);
  assert.equal(cmStatus.over, true);
  assert.equal(cmStatus.inCheck, true);
  assert.equal(cmStatus.reason, 'checkmate');
  assert.equal(cmStatus.winner, 'r');

  // 2. Stalemate (Black King NOT in check at (0,3), cannot move right to (0,4) due to rK at (9,4),
  // cannot move down to (1,3) due to rR on row 1) -> 0 legal moves, NOT in check -> Red WINS!
  const smBoard = createEmptyBoard();
  smBoard[0][3] = 'bK';
  smBoard[9][4] = 'rK'; // Controls col 4 via Flying General
  smBoard[1][8] = 'rR'; // Controls row 1
  const smState = createCustomState(smBoard, 'b');
  const smStatus = evaluateGameStatus(smState);
  assert.equal(smStatus.over, true);
  assert.equal(smStatus.inCheck, false);
  assert.equal(smStatus.reason, 'stalemate');
  assert.equal(smStatus.winner, 'r', 'Trong Cờ Tướng, hết nước đi (Stalemate) vẫn bị xử THUA ngay lập tức');
});

test('Hòa cờ do hết quân tấn công (Insufficient Material) & lặp lại trạng thái 3 lần (Threefold)', () => {
  // Insufficient material: only Generals + Advisors + Elephants
  const insBoard = createEmptyBoard();
  insBoard[0][4] = 'bK';
  insBoard[0][3] = 'bA';
  insBoard[2][2] = 'bE';
  insBoard[9][5] = 'rK';
  insBoard[9][4] = 'rA';
  insBoard[7][6] = 'rE';
  const insState = createCustomState(insBoard, 'r');
  const insStatus = evaluateGameStatus(insState);
  assert.equal(insStatus.over, true);
  assert.equal(insStatus.winner, null);
  assert.equal(insStatus.reason, 'insufficient');

  // Threefold repetition
  const repBoard = createEmptyBoard();
  repBoard[0][4] = 'bK';
  repBoard[9][3] = 'rK';
  repBoard[5][0] = 'rR';
  repBoard[4][8] = 'bR';
  let st = createCustomState(repBoard, 'r');
  // Repeat exact cycle twice so initial position reaches count === 3
  const cycle = [
    [[5, 0], [5, 1]],
    [[4, 8], [4, 7]],
    [[5, 1], [5, 0]],
    [[4, 7], [4, 8]],
  ];
  let lastRes = null;
  for (let round = 0; round < 2; round++) {
    for (const [from, to] of cycle) {
      lastRes = makeMove(st, from, to);
      assert.ok(lastRes);
      st = lastRes.state;
    }
  }
  assert.equal(lastRes.status.over, true);
  assert.equal(lastRes.status.winner, null);
  assert.equal(lastRes.status.reason, 'threefold');
});

test('AI Bot (Dễ / Trung bình / Khó): tìm ra nước chiếu bí 1 nước và mô phỏng AI vs AI luôn hợp lệ, không crash/timeout', () => {
  // Mate-in-1 puzzle: Red Rook at (2,8) moves to (0,8) to checkmate Black King at (0,4) with Red Rook at (1,7)
  const mateBoard = createEmptyBoard();
  mateBoard[0][4] = 'bK';
  mateBoard[1][7] = 'rR';
  mateBoard[2][8] = 'rR';
  mateBoard[9][3] = 'rK';
  const mateState = createCustomState(mateBoard, 'r');
  const best = chooseAIMove(mateState, 'medium');
  assert.ok(best);
  const res = makeMove(mateState, best.from, best.to);
  assert.ok(res && res.status.over && res.status.winner === 'r', 'AI phải nhìn ra nước chiếu bí ngay lập tức');

  // Simulate 12 plies of AI vs AI testing all 3 difficulties (easy, medium, hard)
  let simState = createInitialState();
  const diffs = ['easy', 'medium', 'hard'];
  for (let ply = 0; ply < 12; ply++) {
    const diff = diffs[ply % diffs.length];
    const t0 = Date.now();
    const aiMove = chooseAIMove(simState, diff, { timeBudgetMs: 1200 });
    const elapsed = Date.now() - t0;

    assert.ok(aiMove, `AI (${diff}) phải trả về nước đi ở lượt ${ply + 1}`);
    assert.ok(elapsed < 3000, `AI (${diff}) không được timeout (mất ${elapsed}ms)`);

    const applied = makeMove(simState, aiMove.from, aiMove.to);
    assert.ok(applied, `Nước đi AI trả về phải hợp lệ 100% ở lượt ${ply + 1}`);
    simState = applied.state;
    if (applied.status.over) break;
  }
  assert.ok(simState.history.length >= 10, 'Mô phỏng AI vs AI phải diễn ra trơn tru nhiều lượt');
});
