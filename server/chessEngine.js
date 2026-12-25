// Complete FIDE Chess rules engine + tactical AI (minimax with alpha-beta pruning).
// Board: 8x8 array; row 0 = rank 8 (black back rank), row 7 = rank 1 (white back rank).
// Piece format: null | 'wP' | 'wN' | 'wB' | 'wR' | 'wQ' | 'wK' | 'bP' | 'bN' | 'bB' | 'bR' | 'bQ' | 'bK'

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PIECE_VALUES = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

// Piece-square tables (from White's perspective, row 0 = rank 8, row 7 = rank 1)
const PST = {
  P: [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [50, 50, 50, 50, 50, 50, 50, 50],
    [10, 10, 20, 30, 30, 20, 10, 10],
    [5, 5, 10, 25, 25, 10, 5, 5],
    [0, 0, 0, 20, 20, 0, 0, 0],
    [5, -5, -10, 0, 0, -10, -5, 5],
    [5, 10, 10, -20, -20, 10, 10, 5],
    [0, 0, 0, 0, 0, 0, 0, 0],
  ],
  N: [
    [-50, -40, -30, -30, -30, -30, -40, -50],
    [-40, -20, 0, 0, 0, 0, -20, -40],
    [-30, 0, 10, 15, 15, 10, 0, -30],
    [-30, 5, 15, 20, 20, 15, 5, -30],
    [-30, 0, 15, 20, 20, 15, 0, -30],
    [-30, 5, 10, 15, 15, 10, 5, -30],
    [-40, -20, 0, 5, 5, 0, -20, -40],
    [-50, -40, -30, -30, -30, -30, -40, -50],
  ],
  B: [
    [-20, -10, -10, -10, -10, -10, -10, -20],
    [-10, 0, 0, 0, 0, 0, 0, -10],
    [-10, 0, 5, 10, 10, 5, 0, -10],
    [-10, 5, 5, 10, 10, 5, 5, -10],
    [-10, 0, 10, 10, 10, 10, 0, -10],
    [-10, 10, 10, 10, 10, 10, 10, -10],
    [-10, 5, 0, 0, 0, 0, 5, -10],
    [-20, -10, -10, -10, -10, -10, -10, -20],
  ],
  R: [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [5, 10, 10, 10, 10, 10, 10, 5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [0, 0, 0, 5, 5, 0, 0, 0],
  ],
  Q: [
    [-20, -10, -10, -5, -5, -10, -10, -20],
    [-10, 0, 0, 0, 0, 0, 0, -10],
    [-10, 0, 5, 5, 5, 5, 0, -10],
    [-5, 0, 5, 5, 5, 5, 0, -5],
    [0, 0, 5, 5, 5, 5, 0, -5],
    [-10, 5, 5, 5, 5, 5, 0, -10],
    [-10, 0, 5, 0, 0, 0, 0, -10],
    [-20, -10, -10, -5, -5, -10, -10, -20],
  ],
  K: [
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-20, -30, -30, -40, -40, -30, -30, -20],
    [-10, -20, -20, -20, -20, -20, -20, -10],
    [20, 20, 0, 0, 0, 0, 20, 20],
    [20, 30, 10, 0, 0, 10, 30, 20],
  ],
};

function createInitialBoard() {
  return [
    ['bR', 'bN', 'bB', 'bQ', 'bK', 'bB', 'bN', 'bR'],
    ['bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP'],
    ['wR', 'wN', 'wB', 'wQ', 'wK', 'wB', 'wN', 'wR'],
  ];
}

function cloneBoard(board) {
  return board.map((row) => row.slice());
}

function createInitialState() {
  const state = {
    board: createInitialBoard(),
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null, // { r, c } target square or null
    halfmoveClock: 0,
    fullmoveNumber: 1,
    history: [], // [{ from, to, piece, captured, promotion, castling, enPassant, san }]
    positionCounts: {},
    captured: { w: [], b: [] }, // pieces captured BY w and BY b
  };
  const key = positionKey(state);
  state.positionCounts[key] = 1;
  return state;
}

function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function oppColor(color) {
  return color === 'w' ? 'b' : 'w';
}

function squareName(r, c) {
  return `${FILES[c]}${8 - r}`;
}

function positionKey(state) {
  const rows = state.board.map((row) => row.map((p) => p || '.').join('')).join('/');
  const cast = `${state.castling.wK ? 'K' : ''}${state.castling.wQ ? 'Q' : ''}${state.castling.bK ? 'k' : ''}${state.castling.bQ ? 'q' : ''}` || '-';
  const ep = state.enPassant ? `${state.enPassant.r},${state.enPassant.c}` : '-';
  return `${rows}|${state.turn}|${cast}|${ep}`;
}

function findKing(board, color) {
  const target = `${color}K`;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === target) return [r, c];
    }
  }
  return null;
}

function isSquareAttacked(board, r, c, byColor) {
  // Pawn attacks
  const pawnDir = byColor === 'w' ? 1 : -1;
  const pr = r + pawnDir;
  if (inBounds(pr, c - 1) && board[pr][c - 1] === `${byColor}P`) return true;
  if (inBounds(pr, c + 1) && board[pr][c + 1] === `${byColor}P`) return true;

  // Knight attacks
  const kJumps = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  for (const [dr, dc] of kJumps) {
    const nr = r + dr;
    const nc = c + dc;
    if (inBounds(nr, nc) && board[nr][nc] === `${byColor}N`) return true;
  }

  // King attacks
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc) && board[nr][nc] === `${byColor}K`) return true;
    }
  }

  // Rook / Queen orthogonal rays
  const ortho = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of ortho) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p) {
        if (p === `${byColor}R` || p === `${byColor}Q`) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  // Bishop / Queen diagonal rays
  const diag = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  for (const [dr, dc] of diag) {
    let nr = r + dr;
    let nc = c + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p) {
        if (p === `${byColor}B` || p === `${byColor}Q`) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  return false;
}

function isInCheck(board, color) {
  const king = findKing(board, color);
  if (!king) return false;
  return isSquareAttacked(board, king[0], king[1], oppColor(color));
}

function applyMoveOnBoard(board, move) {
  const next = cloneBoard(board);
  const { from, to, promotion, enPassant, castling } = move;
  const piece = next[from[0]][from[1]];
  next[from[0]][from[1]] = null;

  if (enPassant) {
    next[from[0]][to[1]] = null;
  }

  if (castling === 'K') {
    next[from[0]][5] = next[from[0]][7];
    next[from[0]][7] = null;
  } else if (castling === 'Q') {
    next[from[0]][3] = next[from[0]][0];
    next[from[0]][0] = null;
  }

  next[to[0]][to[1]] = promotion ? `${piece[0]}${promotion}` : piece;
  return next;
}

function generatePseudoMoves(state, color) {
  const board = state.board;
  const moves = [];
  const enemy = oppColor(color);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p[0] !== color) continue;
      const type = p[1];

      if (type === 'P') {
        const dir = color === 'w' ? -1 : 1;
        const startRow = color === 'w' ? 6 : 1;
        const promoRow = color === 'w' ? 0 : 7;

        // Forward 1
        const r1 = r + dir;
        if (inBounds(r1, c) && !board[r1][c]) {
          if (r1 === promoRow) {
            for (const pr of ['Q', 'R', 'B', 'N']) {
              moves.push({ from: [r, c], to: [r1, c], piece: p, promotion: pr });
            }
          } else {
            moves.push({ from: [r, c], to: [r1, c], piece: p });
            // Forward 2
            const r2 = r + 2 * dir;
            if (r === startRow && !board[r2][c]) {
              moves.push({ from: [r, c], to: [r2, c], piece: p, doublePush: true });
            }
          }
        }

        // Diagonal captures & en passant
        for (const dc of [-1, 1]) {
          const nc = c + dc;
          if (!inBounds(r1, nc)) continue;
          const target = board[r1][nc];
          if (target && target[0] === enemy) {
            if (r1 === promoRow) {
              for (const pr of ['Q', 'R', 'B', 'N']) {
                moves.push({ from: [r, c], to: [r1, nc], piece: p, captured: target, promotion: pr });
              }
            } else {
              moves.push({ from: [r, c], to: [r1, nc], piece: p, captured: target });
            }
          } else if (state.enPassant && state.enPassant.r === r1 && state.enPassant.c === nc) {
            const epCaptured = board[r][nc];
            if (epCaptured === `${enemy}P`) {
              moves.push({ from: [r, c], to: [r1, nc], piece: p, captured: epCaptured, enPassant: true });
            }
          }
        }
      } else if (type === 'N') {
        const jumps = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
        for (const [dr, dc] of jumps) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const t = board[nr][nc];
          if (!t || t[0] === enemy) {
            moves.push({ from: [r, c], to: [nr, nc], piece: p, captured: t || null });
          }
        }
      } else if (type === 'B' || type === 'R' || type === 'Q') {
        const dirs = [];
        if (type === 'B' || type === 'Q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        if (type === 'R' || type === 'Q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr;
          let nc = c + dc;
          while (inBounds(nr, nc)) {
            const t = board[nr][nc];
            if (!t) {
              moves.push({ from: [r, c], to: [nr, nc], piece: p });
            } else {
              if (t[0] === enemy) {
                moves.push({ from: [r, c], to: [nr, nc], piece: p, captured: t });
              }
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (type === 'K') {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (!inBounds(nr, nc)) continue;
            const t = board[nr][nc];
            if (!t || t[0] === enemy) {
              moves.push({ from: [r, c], to: [nr, nc], piece: p, captured: t || null });
            }
          }
        }

        // Castling
        const homeRow = color === 'w' ? 7 : 0;
        if (r === homeRow && c === 4 && !isSquareAttacked(board, homeRow, 4, enemy)) {
          if (
            state.castling[`${color}K`] &&
            board[homeRow][7] === `${color}R` &&
            !board[homeRow][5] &&
            !board[homeRow][6] &&
            !isSquareAttacked(board, homeRow, 5, enemy) &&
            !isSquareAttacked(board, homeRow, 6, enemy)
          ) {
            moves.push({ from: [homeRow, 4], to: [homeRow, 6], piece: p, castling: 'K' });
          }
          if (
            state.castling[`${color}Q`] &&
            board[homeRow][0] === `${color}R` &&
            !board[homeRow][1] &&
            !board[homeRow][2] &&
            !board[homeRow][3] &&
            !isSquareAttacked(board, homeRow, 3, enemy) &&
            !isSquareAttacked(board, homeRow, 2, enemy)
          ) {
            moves.push({ from: [homeRow, 4], to: [homeRow, 2], piece: p, castling: 'Q' });
          }
        }
      }
    }
  }

  return moves;
}

function getLegalMoves(state, color = state.turn) {
  const pseudo = generatePseudoMoves(state, color);
  const legal = [];
  for (const m of pseudo) {
    const nextBoard = applyMoveOnBoard(state.board, m);
    if (!isInCheck(nextBoard, color)) {
      legal.push(m);
    }
  }
  return legal;
}

function isInsufficientMaterial(board) {
  const pieces = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p[1] === 'K') continue;
      pieces.push({ p, r, c });
    }
  }
  if (pieces.length === 0) return true;
  if (pieces.length === 1 && (pieces[0].p[1] === 'N' || pieces[0].p[1] === 'B')) return true;
  if (pieces.length === 2 && pieces[0].p[1] === 'B' && pieces[1].p[1] === 'B' && pieces[0].p[0] !== pieces[1].p[0]) {
    const sqColor0 = (pieces[0].r + pieces[0].c) % 2;
    const sqColor1 = (pieces[1].r + pieces[1].c) % 2;
    if (sqColor0 === sqColor1) return true;
  }
  return false;
}

function buildSan(move, nextBoard, nextColor, allLegalBefore, statusAfter) {
  if (move.castling === 'K') {
    const suffix = statusAfter.checkmate ? '#' : statusAfter.inCheck ? '+' : '';
    return `O-O${suffix}`;
  }
  if (move.castling === 'Q') {
    const suffix = statusAfter.checkmate ? '#' : statusAfter.inCheck ? '+' : '';
    return `O-O-O${suffix}`;
  }

  const type = move.piece[1];
  let san = '';
  if (type === 'P') {
    if (move.captured) san += FILES[move.from[1]];
  } else {
    san += type;
    // Disambiguation if another same piece can reach same destination
    const ambig = allLegalBefore.filter(
      (m) =>
        m.piece === move.piece &&
        m.to[0] === move.to[0] &&
        m.to[1] === move.to[1] &&
        (m.from[0] !== move.from[0] || m.from[1] !== move.from[1])
    );
    if (ambig.length > 0) {
      const sameFile = ambig.some((m) => m.from[1] === move.from[1]);
      const sameRank = ambig.some((m) => m.from[0] === move.from[0]);
      if (!sameFile) san += FILES[move.from[1]];
      else if (!sameRank) san += String(8 - move.from[0]);
      else san += squareName(move.from[0], move.from[1]);
    }
  }

  if (move.captured) san += 'x';
  san += squareName(move.to[0], move.to[1]);
  if (move.promotion) san += `=${move.promotion}`;
  if (statusAfter.checkmate) san += '#';
  else if (statusAfter.inCheck) san += '+';
  return san;
}

function evaluateGameStatus(state) {
  const color = state.turn;
  const legal = getLegalMoves(state, color);
  const inCheck = isInCheck(state.board, color);

  if (legal.length === 0) {
    if (inCheck) {
      return { over: true, winner: oppColor(color), reason: 'checkmate', inCheck: true, checkmate: true, legalMoves: legal };
    }
    return { over: true, winner: null, reason: 'stalemate', inCheck: false, checkmate: false, legalMoves: legal };
  }

  if (isInsufficientMaterial(state.board)) {
    return { over: true, winner: null, reason: 'insufficient_material', inCheck, checkmate: false, legalMoves: legal };
  }

  if (state.halfmoveClock >= 100) {
    return { over: true, winner: null, reason: 'fifty_move', inCheck, checkmate: false, legalMoves: legal };
  }

  const key = positionKey(state);
  if ((state.positionCounts[key] || 0) >= 3) {
    return { over: true, winner: null, reason: 'repetition', inCheck, checkmate: false, legalMoves: legal };
  }

  return { over: false, winner: null, reason: null, inCheck, checkmate: false, legalMoves: legal };
}

function makeMove(state, from, to, promotion = 'Q') {
  const legal = getLegalMoves(state, state.turn);
  const promoUpper = String(promotion || 'Q').toUpperCase();
  const matched = legal.find(
    (m) =>
      m.from[0] === from[0] &&
      m.from[1] === from[1] &&
      m.to[0] === to[0] &&
      m.to[1] === to[1] &&
      (!m.promotion || m.promotion === promoUpper)
  );
  if (!matched) return null;

  const movingColor = state.turn;
  const nextBoard = applyMoveOnBoard(state.board, matched);
  const nextCastling = { ...state.castling };

  if (matched.piece === 'wK') { nextCastling.wK = false; nextCastling.wQ = false; }
  if (matched.piece === 'bK') { nextCastling.bK = false; nextCastling.bQ = false; }
  if (matched.from[0] === 7 && matched.from[1] === 0) nextCastling.wQ = false;
  if (matched.from[0] === 7 && matched.from[1] === 7) nextCastling.wK = false;
  if (matched.from[0] === 0 && matched.from[1] === 0) nextCastling.bQ = false;
  if (matched.from[0] === 0 && matched.from[1] === 7) nextCastling.bK = false;
  if (matched.to[0] === 7 && matched.to[1] === 0) nextCastling.wQ = false;
  if (matched.to[0] === 7 && matched.to[1] === 7) nextCastling.wK = false;
  if (matched.to[0] === 0 && matched.to[1] === 0) nextCastling.bQ = false;
  if (matched.to[0] === 0 && matched.to[1] === 7) nextCastling.bK = false;

  const nextEnPassant = matched.doublePush
    ? { r: (matched.from[0] + matched.to[0]) / 2, c: matched.from[1] }
    : null;

  const nextHalfmove = matched.piece[1] === 'P' || matched.captured ? 0 : state.halfmoveClock + 1;
  const nextFullmove = movingColor === 'b' ? state.fullmoveNumber + 1 : state.fullmoveNumber;
  const nextCaptured = {
    w: state.captured.w.slice(),
    b: state.captured.b.slice(),
  };
  if (matched.captured) nextCaptured[movingColor].push(matched.captured);

  const nextState = {
    board: nextBoard,
    turn: oppColor(movingColor),
    castling: nextCastling,
    enPassant: nextEnPassant,
    halfmoveClock: nextHalfmove,
    fullmoveNumber: nextFullmove,
    history: state.history.slice(),
    positionCounts: { ...state.positionCounts },
    captured: nextCaptured,
  };

  const pKey = positionKey(nextState);
  nextState.positionCounts[pKey] = (nextState.positionCounts[pKey] || 0) + 1;

  const status = evaluateGameStatus(nextState);
  const san = buildSan(matched, nextBoard, nextState.turn, legal, status);

  const record = {
    from: matched.from,
    to: matched.to,
    piece: matched.piece,
    captured: matched.captured || null,
    promotion: matched.promotion || null,
    castling: matched.castling || null,
    enPassant: Boolean(matched.enPassant),
    san,
  };
  nextState.history.push(record);

  return { state: nextState, move: record, status };
}

function serializeLegalMoves(legalMoves) {
  const map = {};
  for (const m of legalMoves) {
    const key = `${m.from[0]},${m.from[1]}`;
    if (!map[key]) map[key] = [];
    // Deduplicate promotion targets so client sees each destination once with promo flag
    const exists = map[key].find((x) => x.r === m.to[0] && x.c === m.to[1]);
    if (!exists) {
      map[key].push({
        r: m.to[0],
        c: m.to[1],
        capture: Boolean(m.captured),
        promotion: Boolean(m.promotion),
        castling: m.castling || null,
      });
    }
  }
  return map;
}

// ---------------- AI Engine (Minimax + Alpha-Beta) ----------------
function evaluateBoard(board) {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const color = p[0];
      const type = p[1];
      const base = PIECE_VALUES[type] || 0;
      const table = PST[type];
      const posBonus = table ? (color === 'w' ? table[r][c] : table[7 - r][c]) : 0;
      score += color === 'w' ? base + posBonus : -(base + posBonus);
    }
  }
  return score;
}

function orderMoves(moves) {
  return moves.slice().sort((a, b) => {
    const aScore = (a.captured ? (PIECE_VALUES[a.captured[1]] || 0) * 10 - (PIECE_VALUES[a.piece[1]] || 0) : 0) + (a.promotion ? 800 : 0);
    const bScore = (b.captured ? (PIECE_VALUES[b.captured[1]] || 0) * 10 - (PIECE_VALUES[b.piece[1]] || 0) : 0) + (b.promotion ? 800 : 0);
    return bScore - aScore;
  });
}

function minimax(state, depth, alpha, beta, maximizingWhite) {
  const legal = getLegalMoves(state, state.turn);
  if (legal.length === 0) {
    if (isInCheck(state.board, state.turn)) {
      return state.turn === 'w' ? -100000 - depth : 100000 + depth;
    }
    return 0; // stalemate
  }
  if (depth === 0) {
    return evaluateBoard(state.board);
  }

  const ordered = orderMoves(legal);
  if (maximizingWhite) {
    let best = -Infinity;
    for (const m of ordered) {
      const next = applyFastChildState(state, m);
      const val = minimax(next, depth - 1, alpha, beta, false);
      if (val > best) best = val;
      if (val > alpha) alpha = val;
      if (beta <= alpha) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of ordered) {
      const next = applyFastChildState(state, m);
      const val = minimax(next, depth - 1, alpha, beta, true);
      if (val < best) best = val;
      if (val < beta) beta = val;
      if (beta <= alpha) break;
    }
    return best;
  }
}

function applyFastChildState(state, m) {
  const nextBoard = applyMoveOnBoard(state.board, m);
  const nextCastling = { ...state.castling };
  if (m.piece === 'wK') { nextCastling.wK = false; nextCastling.wQ = false; }
  if (m.piece === 'bK') { nextCastling.bK = false; nextCastling.bQ = false; }
  const nextEnPassant = m.doublePush ? { r: (m.from[0] + m.to[0]) / 2, c: m.from[1] } : null;
  return {
    board: nextBoard,
    turn: oppColor(state.turn),
    castling: nextCastling,
    enPassant: nextEnPassant,
    halfmoveClock: state.halfmoveClock,
    fullmoveNumber: state.fullmoveNumber,
    history: [],
    positionCounts: {},
    captured: state.captured,
  };
}

function chooseAIMove(state, difficulty = 'medium') {
  const legal = getLegalMoves(state, state.turn);
  if (!legal.length) return null;

  if (difficulty === 'easy') {
    // Mix of captures/checks and random legal moves
    const captures = legal.filter((m) => m.captured || m.promotion);
    if (captures.length && Math.random() < 0.65) {
      return captures[Math.floor(Math.random() * captures.length)];
    }
    return legal[Math.floor(Math.random() * legal.length)];
  }

  const depth = difficulty === 'hard' ? 3 : 2;
  const maximizingWhite = state.turn === 'w';
  const ordered = orderMoves(legal);

  let bestScore = maximizingWhite ? -Infinity : Infinity;
  let bestMoves = [];

  for (const m of ordered) {
    const child = applyFastChildState(state, m);
    const val = minimax(child, depth - 1, -Infinity, Infinity, !maximizingWhite);
    if (maximizingWhite) {
      if (val > bestScore) {
        bestScore = val;
        bestMoves = [m];
      } else if (val === bestScore) {
        bestMoves.push(m);
      }
    } else {
      if (val < bestScore) {
        bestScore = val;
        bestMoves = [m];
      } else if (val === bestScore) {
        bestMoves.push(m);
      }
    }
  }

  return bestMoves[Math.floor(Math.random() * bestMoves.length)] || legal[0];
}

module.exports = {
  createInitialState,
  getLegalMoves,
  makeMove,
  evaluateGameStatus,
  serializeLegalMoves,
  isInCheck,
  findKing,
  chooseAIMove,
};
