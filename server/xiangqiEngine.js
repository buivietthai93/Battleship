'use strict';

// Pure Xiangqi (Chinese Chess / Cờ Tướng) Rules Engine & Alpha-Beta AI
// Board: 10 rows (0..9) x 9 cols (0..8)
// Red ('r') starts at bottom (rows 5..9), moves first.
// Black ('b') starts at top (rows 0..4), moves second.
// River lies between row 4 and row 5.
// Palaces: cols 3..5, rows 0..2 (Black) and rows 7..9 (Red).

const ROWS = 10;
const COLS = 9;

const PIECE_TYPES = ['K', 'A', 'E', 'H', 'R', 'C', 'P'];

const PIECE_NAMES_VI = {
  K: 'Tướng',
  A: 'Sĩ',
  E: 'Tượng',
  H: 'Mã',
  R: 'Xe',
  C: 'Pháo',
  P: 'Tốt',
};

const PIECE_HANZI = {
  rK: '帥', rA: '仕', rE: '相', rH: '傌', rR: '俥', rC: '炮', rP: '兵',
  bK: '將', bA: '士', bE: '象', bH: '馬', bR: '車', bC: '砲', bP: '卒',
};

const INITIAL_BOARD = [
  ['bR', 'bH', 'bE', 'bA', 'bK', 'bA', 'bE', 'bH', 'bR'],
  [null, null, null, null, null, null, null, null, null],
  [null, 'bC', null, null, null, null, null, 'bC', null],
  ['bP', null, 'bP', null, 'bP', null, 'bP', null, 'bP'],
  [null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  ['rP', null, 'rP', null, 'rP', null, 'rP', null, 'rP'],
  [null, 'rC', null, null, null, null, null, 'rC', null],
  [null, null, null, null, null, null, null, null, null],
  ['rR', 'rH', 'rE', 'rA', 'rK', 'rA', 'rE', 'rH', 'rR'],
];

const PIECE_VALUE = {
  K: 10000,
  R: 900,
  C: 450,
  H: 400,
  A: 200,
  E: 200,
  P: 100,
};

// Piece-Square Tables from Red's perspective (row 0 = Black's back rank, row 9 = Red's back rank).
// For Black, mirror vertically: row -> 9 - row.
const PST_RED = {
  P: [
    [  9,  9,  9, 11, 13, 11,  9,  9,  9],
    [ 19, 24, 34, 42, 44, 42, 34, 24, 19],
    [ 19, 24, 32, 37, 37, 37, 32, 24, 19],
    [ 19, 23, 27, 29, 30, 29, 27, 23, 19],
    [ 14, 18, 20, 27, 29, 27, 20, 18, 14],
    [  7,  0, 13,  0, 16,  0, 13,  0,  7],
    [  7,  0,  7,  0, 15,  0,  7,  0,  7],
    [  0,  0,  0,  0,  0,  0,  0,  0,  0],
    [  0,  0,  0,  0,  0,  0,  0,  0,  0],
    [  0,  0,  0,  0,  0,  0,  0,  0,  0],
  ],
  C: [
    [ 10, 10,  9, 11, 12, 11,  9, 10, 10],
    [  9,  9,  8, 10, 12, 10,  8,  9,  9],
    [  9,  9,  9, 11, 14, 11,  9,  9,  9],
    [  8,  9,  9, 11, 16, 11,  9,  9,  8],
    [  7,  8,  8, 10, 18, 10,  8,  8,  7],
    [  6,  8,  7, 10, 16, 10,  7,  8,  6],
    [  6,  8,  7, 10, 18, 10,  7,  8,  6],
    [  6, 10,  8, 12, 24, 12,  8, 10,  6],
    [  5,  7,  6,  8, 10,  8,  6,  7,  5],
    [  4,  6,  5,  7,  8,  7,  5,  6,  4],
  ],
  H: [
    [  4,  8, 16, 12,  4, 12, 16,  8,  4],
    [  4, 10, 28, 16,  8, 16, 28, 10,  4],
    [ 12, 14, 16, 20, 18, 20, 16, 14, 12],
    [  8, 24, 18, 24, 20, 24, 18, 24,  8],
    [  6, 16, 14, 18, 16, 18, 14, 16,  6],
    [  4, 12, 16, 14, 12, 14, 16, 12,  4],
    [  2,  6,  8,  6, 10,  6,  8,  6,  2],
    [  4,  2, 12,  8,  4,  8, 12,  2,  4],
    [  0,  2,  4,  4, -2,  4,  4,  2,  0],
    [  0, -4,  0,  0,  0,  0,  0, -4,  0],
  ],
  R: [
    [ 14, 14, 12, 18, 16, 18, 12, 14, 14],
    [ 16, 20, 18, 24, 26, 24, 18, 20, 16],
    [ 12, 12, 12, 18, 18, 18, 12, 12, 12],
    [ 12, 18, 16, 22, 22, 22, 16, 18, 12],
    [ 12, 14, 12, 18, 18, 18, 12, 14, 12],
    [ 12, 16, 14, 20, 20, 20, 14, 16, 12],
    [  6, 10,  8, 14, 14, 14,  8, 10,  6],
    [  4,  8,  6, 14, 12, 14,  6,  8,  4],
    [  8,  4,  8, 16,  8, 16,  8,  4,  8],
    [ -2, 10,  6, 14, 12, 14,  6, 10, -2],
  ],
  E: [
    [ 0, 0,  0, 0, 0, 0,  0, 0, 0],
    [ 0, 0,  0, 0, 0, 0,  0, 0, 0],
    [ 0, 0,  0, 0, 0, 0,  0, 0, 0],
    [ 0, 0,  0, 0, 0, 0,  0, 0, 0],
    [ 0, 0,  0, 0, 0, 0,  0, 0, 0],
    [ 0, 0,  8, 0, 0, 0,  8, 0, 0],
    [ 0, 0,  0, 0, 0, 0,  0, 0, 0],
    [ 6, 0,  0, 0, 18, 0, 0, 0, 6],
    [ 0, 0,  0, 0, 0, 0,  0, 0, 0],
    [ 0, 0, 10, 0, 0, 0, 10, 0, 0],
  ],
  A: [
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  8,  0,  8, 0, 0, 0],
    [ 0, 0, 0,  0, 18,  0, 0, 0, 0],
    [ 0, 0, 0, 10,  0, 10, 0, 0, 0],
  ],
  K: [
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  0,  0,  0, 0, 0, 0],
    [ 0, 0, 0,  1,  1,  1, 0, 0, 0],
    [ 0, 0, 0,  2,  4,  2, 0, 0, 0],
    [ 0, 0, 0,  8, 12,  8, 0, 0, 0],
  ],
};

function otherColor(color) {
  return color === 'r' ? 'b' : 'r';
}

function inBounds(r, c) {
  return r >= 0 && r < ROWS && c >= 0 && c < COLS;
}

function inPalace(color, r, c) {
  if (c < 3 || c > 5) return false;
  return color === 'r' ? (r >= 7 && r <= 9) : (r >= 0 && r <= 2);
}

function isOwnHalf(color, r) {
  return color === 'r' ? r >= 5 : r <= 4;
}

function hasCrossedRiver(color, r) {
  return color === 'r' ? r <= 4 : r >= 5;
}

function cloneBoard(board) {
  return board.map((row) => row.slice());
}

function createEmptyBoard() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

function boardKey(board, turn) {
  let s = turn + '|';
  for (let r = 0; r < ROWS; r++) {
    const row = board[r];
    for (let c = 0; c < COLS; c++) {
      s += row[c] || '..';
    }
  }
  return s;
}

function createInitialState() {
  const board = cloneBoard(INITIAL_BOARD);
  const key = boardKey(board, 'r');
  return {
    board,
    turn: 'r',
    halfMoveClock: 0,
    fullMoveNumber: 1,
    history: [],
    captured: { r: [], b: [] }, // r: black pieces captured by Red; b: red pieces captured by Black
    positionCounts: { [key]: 1 },
  };
}

function createCustomState(board, turn = 'r') {
  const copy = cloneBoard(board);
  const key = boardKey(copy, turn);
  return {
    board: copy,
    turn,
    halfMoveClock: 0,
    fullMoveNumber: 1,
    history: [],
    captured: { r: [], b: [] },
    positionCounts: { [key]: 1 },
  };
}

function findGeneral(board, color) {
  const target = color + 'K';
  // Fast check in palace first
  const rStart = color === 'r' ? 7 : 0;
  const rEnd = color === 'r' ? 9 : 2;
  for (let r = rStart; r <= rEnd; r++) {
    for (let c = 3; c <= 5; c++) {
      if (board[r][c] === target) return [r, c];
    }
  }
  // Fallback full scan (for arbitrary test boards)
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (board[r][c] === target) return [r, c];
    }
  }
  return null;
}

function areGeneralsFacing(board) {
  const rK = findGeneral(board, 'r');
  const bK = findGeneral(board, 'b');
  if (!rK || !bK) return false;
  if (rK[1] !== bK[1]) return false;
  const col = rK[1];
  const minR = Math.min(rK[0], bK[0]);
  const maxR = Math.max(rK[0], bK[0]);
  for (let r = minR + 1; r < maxR; r++) {
    if (board[r][col]) return false;
  }
  return true;
}

const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const HORSE_ATTACK_OFFSETS = [
  [-2, -1], [-2, 1], [2, -1], [2, 1],
  [-1, -2], [-1, 2], [1, -2], [1, 2],
];

// Checks whether `color`'s General is currently attacked by `enemy` (excluding flying general).
function isGeneralAttacked(board, color) {
  const king = findGeneral(board, color);
  if (!king) return false;
  const [kr, kc] = king;
  const enemy = otherColor(color);
  const enemyR = enemy + 'R';
  const enemyC = enemy + 'C';
  const enemyH = enemy + 'H';
  const enemyP = enemy + 'P';

  // 1. Orthogonal rays: Rook (0 screens) & Cannon (exactly 1 screen)
  for (let d = 0; d < 4; d++) {
    const dr = ORTHO_DIRS[d][0];
    const dc = ORTHO_DIRS[d][1];
    let r = kr + dr;
    let c = kc + dc;
    let jumped = false;
    while (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
      const p = board[r][c];
      if (p) {
        if (!jumped) {
          if (p === enemyR) return true;
          jumped = true;
        } else {
          if (p === enemyC) return true;
          break;
        }
      }
      r += dr;
      c += dc;
    }
  }

  // 2. Horse attacks (leg is strictly adjacent to the Horse -> (kr + sign(dr), kc + sign(dc)))
  for (let i = 0; i < 8; i++) {
    const dr = HORSE_ATTACK_OFFSETS[i][0];
    const dc = HORSE_ATTACK_OFFSETS[i][1];
    const hr = kr + dr;
    const hc = kc + dc;
    if (hr < 0 || hr >= ROWS || hc < 0 || hc >= COLS) continue;
    if (board[hr][hc] === enemyH) {
      const legR = kr + (dr > 0 ? 1 : -1);
      const legC = kc + (dc > 0 ? 1 : -1);
      if (!board[legR][legC]) return true;
    }
  }

  // 3. Pawn attacks
  // Enemy Pawn advancing toward `color`'s General:
  // If enemy is Black ('b', moves +1 row), a Black pawn at (kr - 1, kc) attacks (kr, kc).
  // If enemy is Red ('r', moves -1 row), a Red pawn at (kr + 1, kc) attacks (kr, kc).
  const pawnFromR = enemy === 'b' ? kr - 1 : kr + 1;
  if (pawnFromR >= 0 && pawnFromR < ROWS && board[pawnFromR][kc] === enemyP) {
    return true;
  }
  // Sideways pawn attacks only if the enemy pawn has crossed the river
  if (hasCrossedRiver(enemy, kr)) {
    if (kc - 1 >= 0 && board[kr][kc - 1] === enemyP) return true;
    if (kc + 1 < COLS && board[kr][kc + 1] === enemyP) return true;
  }

  return false;
}

// In Xiangqi, a side is "in check" if its General is attacked by an enemy piece.
function isInCheck(board, color) {
  return isGeneralAttacked(board, color);
}

// Generate all pseudo-legal moves for a single piece at (r, c)
function generatePseudoMovesForPiece(board, r, c, out) {
  const piece = board[r][c];
  if (!piece) return;
  const color = piece[0];
  const type = piece[1];

  if (type === 'K') {
    for (let i = 0; i < 4; i++) {
      const nr = r + ORTHO_DIRS[i][0];
      const nc = c + ORTHO_DIRS[i][1];
      if (!inPalace(color, nr, nc)) continue;
      const target = board[nr][nc];
      if (!target || target[0] !== color) {
        out.push({ from: [r, c], to: [nr, nc], piece, captured: target || null });
      }
    }
    return;
  }

  if (type === 'A') {
    const diag = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    for (let i = 0; i < 4; i++) {
      const nr = r + diag[i][0];
      const nc = c + diag[i][1];
      if (!inPalace(color, nr, nc)) continue;
      const target = board[nr][nc];
      if (!target || target[0] !== color) {
        out.push({ from: [r, c], to: [nr, nc], piece, captured: target || null });
      }
    }
    return;
  }

  if (type === 'E') {
    const steps = [[-2, -2], [-2, 2], [2, -2], [2, 2]];
    for (let i = 0; i < 4; i++) {
      const dr = steps[i][0];
      const dc = steps[i][1];
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc) || !isOwnHalf(color, nr)) continue;
      // Elephant eye (mắt Tượng)
      if (board[r + (dr >> 1)][c + (dc >> 1)]) continue;
      const target = board[nr][nc];
      if (!target || target[0] !== color) {
        out.push({ from: [r, c], to: [nr, nc], piece, captured: target || null });
      }
    }
    return;
  }

  if (type === 'H') {
    // [legDr, legDc, [target1Dr, target1Dc], [target2Dr, target2Dc]]
    const legs = [
      [-1, 0, -2, -1, -2, 1],
      [1, 0, 2, -1, 2, 1],
      [0, -1, -1, -2, 1, -2],
      [0, 1, -1, 2, 1, 2],
    ];
    for (let i = 0; i < 4; i++) {
      const legR = r + legs[i][0];
      const legC = c + legs[i][1];
      if (!inBounds(legR, legC) || board[legR][legC]) continue; // Horse leg blocked (cản chân Mã)
      for (let j = 2; j <= 4; j += 2) {
        const nr = r + legs[i][j];
        const nc = c + legs[i][j + 1];
        if (!inBounds(nr, nc)) continue;
        const target = board[nr][nc];
        if (!target || target[0] !== color) {
          out.push({ from: [r, c], to: [nr, nc], piece, captured: target || null });
        }
      }
    }
    return;
  }

  if (type === 'R') {
    for (let d = 0; d < 4; d++) {
      const dr = ORTHO_DIRS[d][0];
      const dc = ORTHO_DIRS[d][1];
      let nr = r + dr;
      let nc = c + dc;
      while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
        const target = board[nr][nc];
        if (!target) {
          out.push({ from: [r, c], to: [nr, nc], piece, captured: null });
        } else {
          if (target[0] !== color) {
            out.push({ from: [r, c], to: [nr, nc], piece, captured: target });
          }
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return;
  }

  if (type === 'C') {
    for (let d = 0; d < 4; d++) {
      const dr = ORTHO_DIRS[d][0];
      const dc = ORTHO_DIRS[d][1];
      let nr = r + dr;
      let nc = c + dc;
      let jumped = false;
      while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
        const target = board[nr][nc];
        if (!jumped) {
          if (!target) {
            out.push({ from: [r, c], to: [nr, nc], piece, captured: null });
          } else {
            jumped = true; // Found screen piece (ngòi)
          }
        } else if (target) {
          if (target[0] !== color) {
            out.push({ from: [r, c], to: [nr, nc], piece, captured: target });
          }
          break; // Cannot jump over a second piece
        }
        nr += dr;
        nc += dc;
      }
    }
    return;
  }

  if (type === 'P') {
    const forwardDr = color === 'r' ? -1 : 1;
    const fr = r + forwardDr;
    if (inBounds(fr, c)) {
      const target = board[fr][c];
      if (!target || target[0] !== color) {
        out.push({ from: [r, c], to: [fr, c], piece, captured: target || null });
      }
    }
    if (hasCrossedRiver(color, r)) {
      if (c - 1 >= 0) {
        const left = board[r][c - 1];
        if (!left || left[0] !== color) {
          out.push({ from: [r, c], to: [r, c - 1], piece, captured: left || null });
        }
      }
      if (c + 1 < COLS) {
        const right = board[r][c + 1];
        if (!right || right[0] !== color) {
          out.push({ from: [r, c], to: [r, c + 1], piece, captured: right || null });
        }
      }
    }
  }
}

function generatePseudoMoves(board, color) {
  const moves = [];
  for (let r = 0; r < ROWS; r++) {
    const row = board[r];
    for (let c = 0; c < COLS; c++) {
      const p = row[c];
      if (p && p[0] === color) {
        generatePseudoMovesForPiece(board, r, c, moves);
      }
    }
  }
  return moves;
}

// Fast in-place legality test: after moving, own General must NOT be attacked AND Generals must NOT face each other.
function isMoveLegalOnBoard(board, move, color) {
  const [fr, fc] = move.from;
  const [tr, tc] = move.to;
  const moved = board[fr][fc];
  const captured = board[tr][tc];
  board[tr][tc] = moved;
  board[fr][fc] = null;

  const illegal = areGeneralsFacing(board) || isGeneralAttacked(board, color);

  board[fr][fc] = moved;
  board[tr][tc] = captured;
  return !illegal;
}

function getLegalMoves(stateOrBoard, colorOverride = null) {
  const board = Array.isArray(stateOrBoard) ? stateOrBoard : stateOrBoard.board;
  const color = colorOverride || (Array.isArray(stateOrBoard) ? 'r' : stateOrBoard.turn);
  const pseudo = generatePseudoMoves(board, color);
  const legal = [];
  for (let i = 0; i < pseudo.length; i++) {
    if (isMoveLegalOnBoard(board, pseudo[i], color)) {
      legal.push(pseudo[i]);
    }
  }
  return legal;
}

function isInsufficientMaterial(board) {
  // Draw if neither side has any attacking piece (R, C, H, P).
  // (Only Kings, Advisors, Elephants remain -> impossible to force checkmate.)
  for (let r = 0; r < ROWS; r++) {
    const row = board[r];
    for (let c = 0; c < COLS; c++) {
      const p = row[c];
      if (!p) continue;
      const t = p[1];
      if (t === 'R' || t === 'C' || t === 'H' || t === 'P') {
        return false;
      }
    }
  }
  return true;
}

// Standard Vietnamese Xiangqi move notation: e.g. "Pháo 2 bình 5", "Mã 8 tiến 7"
function formatMoveNotation(boardBefore, move) {
  const [fr, fc] = move.from;
  const [tr, tc] = move.to;
  const color = move.piece[0];
  const type = move.piece[1];
  const name = PIECE_NAMES_VI[type] || type;

  // File numbers 1..9 from each player's right to left:
  // Red: col 8 -> 1, col 0 -> 9 (9 - c)
  // Black: col 0 -> 1, col 8 -> 9 (c + 1)
  const fromFile = color === 'r' ? (9 - fc) : (fc + 1);
  const toFile = color === 'r' ? (9 - tc) : (tc + 1);

  const forwardSign = color === 'r' ? -1 : 1;
  const dr = (tr - fr) * forwardSign; // > 0 means tiến (forward), < 0 means thoái (backward), 0 means bình (horizontal)

  let action;
  let dest;
  if (dr === 0) {
    action = 'bình';
    dest = toFile;
  } else {
    action = dr > 0 ? 'tiến' : 'thoái';
    if (type === 'H' || type === 'E' || type === 'A') {
      dest = toFile;
    } else {
      dest = Math.abs(tr - fr);
    }
  }

  const capMark = move.captured ? '×' : '';
  return `${name} ${fromFile} ${action} ${dest}${capMark}`;
}

function evaluateGameStatus(state) {
  const legalMoves = getLegalMoves(state);
  const inCheck = isInCheck(state.board, state.turn);

  // In Xiangqi, having NO legal moves is an immediate LOSS — whether in check (checkmate) or not (stalemate / hết nước đi).
  if (legalMoves.length === 0) {
    return {
      over: true,
      winner: otherColor(state.turn),
      reason: inCheck ? 'checkmate' : 'stalemate',
      inCheck,
      legalMoves,
    };
  }

  if (isInsufficientMaterial(state.board)) {
    return { over: true, winner: null, reason: 'insufficient', inCheck, legalMoves };
  }

  const key = boardKey(state.board, state.turn);
  if (state.positionCounts && (state.positionCounts[key] || 0) >= 3) {
    return { over: true, winner: null, reason: 'threefold', inCheck, legalMoves };
  }

  if ((state.halfMoveClock || 0) >= 120) {
    return { over: true, winner: null, reason: 'sixty_move', inCheck, legalMoves };
  }

  return { over: false, winner: null, reason: null, inCheck, legalMoves };
}

function makeMove(state, from, to) {
  if (!state || !Array.isArray(from) || !Array.isArray(to)) return null;
  const [fr, fc] = from;
  const [tr, tc] = to;
  if (!inBounds(fr, fc) || !inBounds(tr, tc)) return null;

  const legal = getLegalMoves(state);
  const chosen = legal.find(
    (m) => m.from[0] === fr && m.from[1] === fc && m.to[0] === tr && m.to[1] === tc
  );
  if (!chosen) return null;

  const nextBoard = cloneBoard(state.board);
  nextBoard[tr][tc] = chosen.piece;
  nextBoard[fr][fc] = null;

  const nextTurn = otherColor(state.turn);
  const nextCaptured = {
    r: state.captured.r.slice(),
    b: state.captured.b.slice(),
  };
  if (chosen.captured) {
    nextCaptured[state.turn].push(chosen.captured);
  }

  const nextCounts = { ...(state.positionCounts || {}) };
  const key = boardKey(nextBoard, nextTurn);
  nextCounts[key] = (nextCounts[key] || 0) + 1;

  const notation = formatMoveNotation(state.board, chosen);
  const nextState = {
    board: nextBoard,
    turn: nextTurn,
    halfMoveClock: chosen.captured ? 0 : (state.halfMoveClock || 0) + 1,
    fullMoveNumber: state.turn === 'b' ? (state.fullMoveNumber || 1) + 1 : (state.fullMoveNumber || 1),
    history: state.history.slice(),
    captured: nextCaptured,
    positionCounts: nextCounts,
  };

  const status = evaluateGameStatus(nextState);
  let suffix = '';
  if (status.over && status.winner) suffix = '#';
  else if (status.inCheck) suffix = '+';

  const moveRecord = {
    from: [fr, fc],
    to: [tr, tc],
    piece: chosen.piece,
    captured: chosen.captured,
    color: state.turn,
    notation: notation + suffix,
    inCheck: status.inCheck,
  };
  nextState.history.push(moveRecord);

  return { state: nextState, move: moveRecord, status };
}

function serializeLegalMoves(legalMoves) {
  const map = {};
  for (let i = 0; i < legalMoves.length; i++) {
    const m = legalMoves[i];
    const key = `${m.from[0]},${m.from[1]}`;
    if (!map[key]) map[key] = [];
    map[key].push({
      r: m.to[0],
      c: m.to[1],
      capture: Boolean(m.captured),
    });
  }
  return map;
}

// =========================================================================
// AI Engine: Minimax + Alpha-Beta Pruning + Move Ordering + Xiangqi PST
// =========================================================================

// Evaluate board from Red's perspective (positive = good for Red)
function evaluateBoard(board) {
  let score = 0;
  for (let r = 0; r < ROWS; r++) {
    const row = board[r];
    for (let c = 0; c < COLS; c++) {
      const p = row[c];
      if (!p) continue;
      const color = p[0];
      const type = p[1];
      const base = PIECE_VALUE[type] || 0;
      const pstTable = PST_RED[type];
      const pst = pstTable ? (color === 'r' ? pstTable[r][c] : pstTable[9 - r][c]) : 0;
      const val = base + pst;
      if (color === 'r') score += val;
      else score -= val;
    }
  }
  return score;
}

function scoreMoveForOrdering(move) {
  let s = 0;
  if (move.captured) {
    // MVV-LVA: Most Valuable Victim - Least Valuable Attacker
    s += 10000 + (PIECE_VALUE[move.captured[1]] || 0) * 10 - (PIECE_VALUE[move.piece[1]] || 0);
  } else {
    const color = move.piece[0];
    const type = move.piece[1];
    const table = PST_RED[type];
    if (table) {
      const fr = move.from[0];
      const fc = move.from[1];
      const tr = move.to[0];
      const tc = move.to[1];
      const fromPst = color === 'r' ? table[fr][fc] : table[9 - fr][fc];
      const toPst = color === 'r' ? table[tr][tc] : table[9 - tr][tc];
      s += (toPst - fromPst);
    }
  }
  return s;
}

function sortMovesInPlace(moves) {
  for (let i = 0; i < moves.length; i++) {
    moves[i]._ord = scoreMoveForOrdering(moves[i]);
  }
  moves.sort((a, b) => b._ord - a._ord);
}

const CHECKMATE_SCORE = 50000;

function negamax(board, depth, alpha, beta, color, ply, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 1023) === 0 && Date.now() >= ctx.deadline) {
    ctx.aborted = true;
    return 0;
  }

  const pseudo = generatePseudoMoves(board, color);
  // Filter to legal moves
  const legal = [];
  for (let i = 0; i < pseudo.length; i++) {
    if (isMoveLegalOnBoard(board, pseudo[i], color)) {
      legal.push(pseudo[i]);
    }
  }

  // No legal moves -> immediate loss in Xiangqi (prefer faster mates / slower losses)
  if (legal.length === 0) {
    return -CHECKMATE_SCORE + ply;
  }

  if (depth <= 0) {
    const evalRed = evaluateBoard(board);
    return color === 'r' ? evalRed : -evalRed;
  }

  sortMovesInPlace(legal);

  let best = -Infinity;
  const nextColor = otherColor(color);

  for (let i = 0; i < legal.length; i++) {
    const m = legal[i];
    const [fr, fc] = m.from;
    const [tr, tc] = m.to;
    const moved = board[fr][fc];
    const captured = board[tr][tc];

    board[tr][tc] = moved;
    board[fr][fc] = null;

    const val = -negamax(board, depth - 1, -beta, -alpha, nextColor, ply + 1, ctx);

    board[fr][fc] = moved;
    board[tr][tc] = captured;

    if (ctx.aborted) return 0;

    if (val > best) best = val;
    if (val > alpha) alpha = val;
    if (alpha >= beta) break;
  }

  return best;
}

function chooseAIMove(state, difficulty = 'medium', options = {}) {
  const legal = getLegalMoves(state);
  if (legal.length === 0) return null;
  if (legal.length === 1) return legal[0];

  const diff = ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium';
  const maxDepth = diff === 'easy' ? 2 : diff === 'medium' ? 3 : 4;
  const timeBudgetMs = options.timeBudgetMs || (diff === 'hard' ? 2200 : diff === 'medium' ? 1200 : 500);

  const board = cloneBoard(state.board);
  const color = state.turn;
  const nextColor = otherColor(color);

  sortMovesInPlace(legal);

  const startTime = Date.now();
  const ctx = {
    nodes: 0,
    deadline: startTime + timeBudgetMs,
    aborted: false,
  };

  let bestScored = legal.map((m) => ({ move: m, score: 0 }));

  // Iterative deepening from depth 1..maxDepth so we always have a valid best move even if time budget hits
  for (let depth = 1; depth <= maxDepth; depth++) {
    ctx.aborted = false;
    const currentScored = [];
    let alpha = -Infinity;
    const beta = Infinity;

    // Order root moves by previous iteration scores for maximum alpha-beta cutoffs
    const orderedRoot = bestScored.map((entry) => entry.move);

    for (let i = 0; i < orderedRoot.length; i++) {
      const m = orderedRoot[i];
      const [fr, fc] = m.from;
      const [tr, tc] = m.to;
      const moved = board[fr][fc];
      const captured = board[tr][tc];

      board[tr][tc] = moved;
      board[fr][fc] = null;

      // Penalize threefold repetition slightly if AI is not losing
      let repPenalty = 0;
      if (state.positionCounts) {
        const key = boardKey(board, nextColor);
        if ((state.positionCounts[key] || 0) >= 2) {
          repPenalty = -120;
        }
      }

      const rootAlpha = diff === 'easy' ? -Infinity : (alpha > -Infinity ? alpha - 20 : -Infinity);
      const val = -negamax(board, depth - 1, -beta, -rootAlpha, nextColor, 1, ctx) + repPenalty;

      board[fr][fc] = moved;
      board[tr][tc] = captured;

      if (ctx.aborted) break;

      currentScored.push({ move: m, score: val });
      if (val > alpha) alpha = val;
    }

    if (!ctx.aborted && currentScored.length === orderedRoot.length) {
      currentScored.sort((a, b) => b.score - a.score);
      bestScored = currentScored;
      // Stop early if forced checkmate found
      if (bestScored[0].score >= CHECKMATE_SCORE - 20) break;
    } else {
      break;
    }
  }

  if (diff === 'easy') {
    // Easy mode: add slight randomness among top moves (unless immediate mate)
    const topScore = bestScored[0].score;
    const candidates = bestScored
      .filter((item) => item.score >= topScore - 110)
      .slice(0, Math.min(5, bestScored.length));
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    return pick.move;
  }

  // Medium / Hard: pick among near-tied best moves for natural variety
  const topScore = bestScored[0].score;
  const margin = diff === 'medium' ? 14 : 4;
  const topPool = bestScored.filter((item) => item.score >= topScore - margin).slice(0, 3);
  return topPool[Math.floor(Math.random() * topPool.length)].move;
}

module.exports = {
  ROWS,
  COLS,
  PIECE_TYPES,
  PIECE_NAMES_VI,
  PIECE_HANZI,
  INITIAL_BOARD,
  PIECE_VALUE,
  otherColor,
  inBounds,
  inPalace,
  isOwnHalf,
  hasCrossedRiver,
  cloneBoard,
  createEmptyBoard,
  boardKey,
  createInitialState,
  createCustomState,
  findGeneral,
  areGeneralsFacing,
  isGeneralAttacked,
  isInCheck,
  getLegalMoves,
  isInsufficientMaterial,
  formatMoveNotation,
  evaluateGameStatus,
  makeMove,
  serializeLegalMoves,
  evaluateBoard,
  chooseAIMove,
};
