'use strict';

// ============================================================================
// Pure 9x9 Classic Sudoku Engine (No UI, Network, or DB dependencies)
// Grid: Array of 81 integers (0 = empty, 1..9 = digit)
// Candidates: 9-bit bitmask per cell (bit d-1 corresponds to digit d)
// ============================================================================

const ALL_MASK = 0x1ff; // 511 (9 bits set for digits 1..9)

const ROW_OF = new Uint8Array(81);
const COL_OF = new Uint8Array(81);
const BOX_OF = new Uint8Array(81);

const ROW_UNITS = Array.from({ length: 9 }, () => new Uint8Array(9));
const COL_UNITS = Array.from({ length: 9 }, () => new Uint8Array(9));
const BOX_UNITS = Array.from({ length: 9 }, () => new Uint8Array(9));

for (let i = 0; i < 81; i++) {
  const r = (i / 9) | 0;
  const c = i % 9;
  const b = ((r / 3) | 0) * 3 + ((c / 3) | 0);
  ROW_OF[i] = r;
  COL_OF[i] = c;
  BOX_OF[i] = b;
  ROW_UNITS[r][c] = i;
  COL_UNITS[c][r] = i;
  const bPos = (r % 3) * 3 + (c % 3);
  BOX_UNITS[b][bPos] = i;
}

const UNITS = [];
for (let r = 0; r < 9; r++) UNITS.push({ type: 'row', index: r, cells: ROW_UNITS[r] });
for (let c = 0; c < 9; c++) UNITS.push({ type: 'col', index: c, cells: COL_UNITS[c] });
for (let b = 0; b < 9; b++) UNITS.push({ type: 'box', index: b, cells: BOX_UNITS[b] });

const PEERS = Array.from({ length: 81 }, (_, i) => {
  const set = new Set();
  const r = ROW_OF[i];
  const c = COL_OF[i];
  const b = BOX_OF[i];
  for (let k = 0; k < 9; k++) {
    set.add(ROW_UNITS[r][k]);
    set.add(COL_UNITS[c][k]);
    set.add(BOX_UNITS[b][k]);
  }
  set.delete(i);
  return Uint8Array.from(set);
});

const SEES_MATRIX = new Uint8Array(81 * 81);
for (let i = 0; i < 81; i++) {
  const p = PEERS[i];
  for (let k = 0; k < p.length; k++) {
    SEES_MATRIX[i * 81 + p[k]] = 1;
  }
}

function sees(a, b) {
  return SEES_MATRIX[a * 81 + b] === 1;
}

// Precomputed 9-bit lookup tables
const BIT_COUNT = new Uint8Array(512);
const MASK_TO_DIGIT = new Uint8Array(512);
const MASK_TO_DIGITS = Array.from({ length: 512 }, () => []);
const LOWEST_BIT_INDEX = new Uint8Array(512);

for (let m = 0; m < 512; m++) {
  let cnt = 0;
  let first = 0;
  const digits = [];
  for (let d = 1; d <= 9; d++) {
    if (m & (1 << (d - 1))) {
      cnt++;
      if (!first) first = d;
      digits.push(d);
    }
  }
  BIT_COUNT[m] = cnt;
  MASK_TO_DIGIT[m] = cnt === 1 ? first : 0;
  LOWEST_BIT_INDEX[m] = first;
  MASK_TO_DIGITS[m] = digits;
}

const SYMMETRY_GROUPS = [];
for (let i = 0; i < 40; i++) {
  SYMMETRY_GROUPS.push([i, 80 - i]);
}
SYMMETRY_GROUPS.push([40]);

const LEVEL_NAMES_VI = {
  1: 'Dễ',
  2: 'Trung bình',
  3: 'Khó',
  4: 'Chuyên gia',
};

const TECHNIQUE_NAMES_VI = {
  'Naked Single': 'Ô đơn (Naked Single)',
  'Hidden Single': 'Số ẩn đơn (Hidden Single)',
  'Locked Candidates': 'Ứng viên khóa (Locked Candidates)',
  'Naked Pair': 'Cặp lộ (Naked Pair)',
  'Hidden Pair': 'Cặp ẩn (Hidden Pair)',
  'Naked Triple': 'Bộ ba lộ (Naked Triple)',
  'Hidden Triple': 'Bộ ba ẩn (Hidden Triple)',
  'X-Wing': 'Cánh chữ X (X-Wing)',
  'XY-Wing': 'Cánh XY (XY-Wing)',
  'Swordfish': 'Cá kiếm (Swordfish)',
  'XYZ-Wing': 'Cánh XYZ (XYZ-Wing)',
  'Simple Colouring': 'Tô màu đơn giản (Simple Colouring)',
};

// ---------------- Seeded PRNG (Mulberry32) ----------------

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return seed >>> 0;
  }
  const str = String(seed ?? 'drakengame-sudoku');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed = 1) {
  let state = hashSeed(seed);
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// ---------------- Grid Parsing & Validation ----------------

function parseGrid(input) {
  if (typeof input === 'string') {
    const clean = input.replace(/\s+/g, '');
    if (clean.length !== 81) return null;
    const out = new Array(81);
    for (let i = 0; i < 81; i++) {
      const ch = clean.charCodeAt(i);
      if (ch === 46) {
        out[i] = 0;
      } else if (ch >= 48 && ch <= 57) {
        out[i] = ch - 48;
      } else {
        return null;
      }
    }
    return out;
  }
  if (Array.isArray(input) || ArrayBuffer.isView(input)) {
    if (input.length !== 81) return null;
    const out = new Array(81);
    for (let i = 0; i < 81; i++) {
      const v = Number(input[i]);
      if (!Number.isInteger(v) || v < 0 || v > 9) return null;
      out[i] = v;
    }
    return out;
  }
  return null;
}

function gridToString(grid) {
  let s = '';
  for (let i = 0; i < 81; i++) s += String(grid[i] || 0);
  return s;
}

function isSymmetric180(grid) {
  const g = parseGrid(grid);
  if (!g) return false;
  for (let i = 0; i < 40; i++) {
    if ((g[i] !== 0) !== (g[80 - i] !== 0)) return false;
  }
  return true;
}

function hasConflicts(grid) {
  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);
  for (let i = 0; i < 81; i++) {
    const v = grid[i];
    if (v === 0) continue;
    if (v < 1 || v > 9) return true;
    const bit = 1 << (v - 1);
    const r = ROW_OF[i];
    const c = COL_OF[i];
    const b = BOX_OF[i];
    if ((rowMask[r] & bit) || (colMask[c] & bit) || (boxMask[b] & bit)) {
      return true;
    }
    rowMask[r] |= bit;
    colMask[c] |= bit;
    boxMask[b] |= bit;
  }
  return false;
}

function isValidCompletedGrid(grid) {
  const g = parseGrid(grid);
  if (!g) return false;
  for (let i = 0; i < 81; i++) {
    if (g[i] < 1 || g[i] > 9) return false;
  }
  return !hasConflicts(g);
}

function computeCandidates(grid) {
  const g = parseGrid(grid);
  if (!g) return null;
  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);

  for (let i = 0; i < 81; i++) {
    const v = g[i];
    if (v === 0) continue;
    const bit = 1 << (v - 1);
    const r = ROW_OF[i];
    const c = COL_OF[i];
    const b = BOX_OF[i];
    if ((rowMask[r] & bit) || (colMask[c] & bit) || (boxMask[b] & bit)) {
      return null; // invalid grid with duplicate
    }
    rowMask[r] |= bit;
    colMask[c] |= bit;
    boxMask[b] |= bit;
  }

  const cands = new Uint16Array(81);
  for (let i = 0; i < 81; i++) {
    if (g[i] === 0) {
      cands[i] = ALL_MASK & ~(rowMask[ROW_OF[i]] | colMask[COL_OF[i]] | boxMask[BOX_OF[i]]);
    } else {
      cands[i] = 0;
    }
  }
  return cands;
}

// ---------------- Backtracking Solution Counter (MRV) ----------------

function countSolutions(grid, limit = 2) {
  const g = parseGrid(grid);
  if (!g) return 0;
  const maxSolutions = Math.max(1, Number(limit) || 2);

  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);
  const empties = new Uint8Array(81);
  let emptyCount = 0;

  for (let i = 0; i < 81; i++) {
    const v = g[i];
    if (v === 0) {
      empties[emptyCount++] = i;
    } else {
      const bit = 1 << (v - 1);
      const r = ROW_OF[i];
      const c = COL_OF[i];
      const b = BOX_OF[i];
      if ((rowMask[r] & bit) || (colMask[c] & bit) || (boxMask[b] & bit)) {
        return 0;
      }
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;
    }
  }

  let solutions = 0;

  function dfs(pos) {
    if (pos === emptyCount) {
      solutions++;
      return;
    }

    // MRV: choose empty cell with fewest candidates among empties[pos..emptyCount-1]
    let bestIdx = pos;
    let bestCell = empties[pos];
    let bestMask =
      ALL_MASK & ~(rowMask[ROW_OF[bestCell]] | colMask[COL_OF[bestCell]] | boxMask[BOX_OF[bestCell]]);
    let bestCnt = BIT_COUNT[bestMask];

    if (bestCnt === 0) return;

    if (bestCnt > 1) {
      for (let k = pos + 1; k < emptyCount; k++) {
        const cell = empties[k];
        const mask =
          ALL_MASK & ~(rowMask[ROW_OF[cell]] | colMask[COL_OF[cell]] | boxMask[BOX_OF[cell]]);
        const cnt = BIT_COUNT[mask];
        if (cnt === 0) return;
        if (cnt < bestCnt) {
          bestCnt = cnt;
          bestIdx = k;
          bestCell = cell;
          bestMask = mask;
          if (cnt === 1) break;
        }
      }
    }

    // Swap chosen cell into empties[pos]
    empties[bestIdx] = empties[pos];
    empties[pos] = bestCell;

    const r = ROW_OF[bestCell];
    const c = COL_OF[bestCell];
    const b = BOX_OF[bestCell];

    let m = bestMask;
    while (m) {
      const bit = m & -m;
      m ^= bit;
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;
      dfs(pos + 1);
      rowMask[r] ^= bit;
      colMask[c] ^= bit;
      boxMask[b] ^= bit;
      if (solutions >= maxSolutions) break;
    }

    // Restore order
    empties[pos] = empties[bestIdx];
    empties[bestIdx] = bestCell;
  }

  dfs(0);
  return solutions;
}

function solveBacktrack(grid) {
  const g = parseGrid(grid);
  if (!g) return null;

  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);
  const empties = new Uint8Array(81);
  let emptyCount = 0;

  for (let i = 0; i < 81; i++) {
    const v = g[i];
    if (v === 0) {
      empties[emptyCount++] = i;
    } else {
      const bit = 1 << (v - 1);
      const r = ROW_OF[i];
      const c = COL_OF[i];
      const b = BOX_OF[i];
      if ((rowMask[r] & bit) || (colMask[c] & bit) || (boxMask[b] & bit)) {
        return null;
      }
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;
    }
  }

  const out = g.slice();

  function dfs(pos) {
    if (pos === emptyCount) return true;

    let bestIdx = pos;
    let bestCell = empties[pos];
    let bestMask =
      ALL_MASK & ~(rowMask[ROW_OF[bestCell]] | colMask[COL_OF[bestCell]] | boxMask[BOX_OF[bestCell]]);
    let bestCnt = BIT_COUNT[bestMask];
    if (bestCnt === 0) return false;

    if (bestCnt > 1) {
      for (let k = pos + 1; k < emptyCount; k++) {
        const cell = empties[k];
        const mask =
          ALL_MASK & ~(rowMask[ROW_OF[cell]] | colMask[COL_OF[cell]] | boxMask[BOX_OF[cell]]);
        const cnt = BIT_COUNT[mask];
        if (cnt === 0) return false;
        if (cnt < bestCnt) {
          bestCnt = cnt;
          bestIdx = k;
          bestCell = cell;
          bestMask = mask;
          if (cnt === 1) break;
        }
      }
    }

    empties[bestIdx] = empties[pos];
    empties[pos] = bestCell;

    const r = ROW_OF[bestCell];
    const c = COL_OF[bestCell];
    const b = BOX_OF[bestCell];

    let m = bestMask;
    while (m) {
      const bit = m & -m;
      m ^= bit;
      const digit = MASK_TO_DIGIT[bit];
      out[bestCell] = digit;
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;
      if (dfs(pos + 1)) return true;
      out[bestCell] = 0;
      rowMask[r] ^= bit;
      colMask[c] ^= bit;
      boxMask[b] ^= bit;
    }

    empties[pos] = empties[bestIdx];
    empties[bestIdx] = bestCell;
    return false;
  }

  return dfs(0) ? out : null;
}

// ---------------- Formatting Helpers (Vietnamese) ----------------

function cellCoordVi(cell) {
  return `hàng ${ROW_OF[cell] + 1}, cột ${COL_OF[cell] + 1}`;
}

function cellShort(cell) {
  return `H${ROW_OF[cell] + 1}C${COL_OF[cell] + 1}`;
}

function unitNameVi(unit) {
  if (unit.type === 'row') return `hàng ${unit.index + 1}`;
  if (unit.type === 'col') return `cột ${unit.index + 1}`;
  return `khối ${unit.index + 1}`;
}

function unitNameCapVi(unit) {
  if (unit.type === 'row') return `Hàng ${unit.index + 1}`;
  if (unit.type === 'col') return `Cột ${unit.index + 1}`;
  return `Khối ${unit.index + 1}`;
}

function formatDigitList(digits) {
  return digits.join(', ');
}

function formatCellList(cells) {
  return cells.map(cellShort).join(', ');
}

// ---------------- Candidate Step Application ----------------

function applyPlacement(grid, cands, cell, digit) {
  const bit = 1 << (digit - 1);
  grid[cell] = digit;
  cands[cell] = 0;
  const peers = PEERS[cell];
  for (let i = 0; i < peers.length; i++) {
    cands[peers[i]] &= ~bit;
  }
}

function applyStep(grid, cands, step) {
  if (step.action === 'place') {
    for (const p of step.placements) {
      applyPlacement(grid, cands, p.cell, p.digit);
    }
  } else if (step.action === 'eliminate') {
    for (const e of step.eliminations) {
      let removeMask = 0;
      for (const d of e.digits) removeMask |= 1 << (d - 1);
      cands[e.cell] &= ~removeMask;
    }
  }
}

// ---------------- 12 Logical Techniques (Exact Spec Order) ----------------

// #1 Naked Single (Level 1)
function findNakedSingle(grid, cands) {
  for (let cell = 0; cell < 81; cell++) {
    if (grid[cell] !== 0) continue;
    const mask = cands[cell];
    if (BIT_COUNT[mask] === 1) {
      const digit = MASK_TO_DIGIT[mask];
      return {
        technique: 'Naked Single',
        techniqueVi: TECHNIQUE_NAMES_VI['Naked Single'],
        level: 1,
        action: 'place',
        placements: [{ cell, digit }],
        eliminations: [],
        focusCells: [cell],
        relatedCells: Array.from(PEERS[cell]),
        areaLabel: `Ô ${cellShort(cell)} (${cellCoordVi(cell)})`,
        explanation: `Ô ở ${cellCoordVi(cell)} chỉ còn duy nhất ứng viên ${digit}, nên điền ${digit}.`,
      };
    }
  }
  return null;
}

// #2 Hidden Single (Level 1)
function findHiddenSingle(grid, cands) {
  for (let u = 0; u < 27; u++) {
    const unit = UNITS[u];
    const cells = unit.cells;
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << (d - 1);
      let count = 0;
      let target = -1;
      for (let k = 0; k < 9; k++) {
        const cell = cells[k];
        if (grid[cell] === d) {
          count = 0;
          break;
        }
        if (cands[cell] & bit) {
          count++;
          target = cell;
          if (count > 1) break;
        }
      }
      if (count === 1) {
        return {
          technique: 'Hidden Single',
          techniqueVi: TECHNIQUE_NAMES_VI['Hidden Single'],
          level: 1,
          action: 'place',
          placements: [{ cell: target, digit: d }],
          eliminations: [],
          focusCells: [target],
          relatedCells: Array.from(cells),
          unit: { type: unit.type, index: unit.index },
          areaLabel: unitNameCapVi(unit),
          explanation: `Trong ${unitNameVi(unit)}, số ${d} chỉ còn đặt được ở ${cellCoordVi(target)}.`,
        };
      }
    }
  }
  return null;
}

// #3 Locked Candidates (Level 2): Pointing (Box->Line) & Claiming (Line->Box)
function findLockedCandidates(grid, cands) {
  // Part A: Pointing (Box -> Row/Col)
  for (let b = 0; b < 9; b++) {
    const boxCells = BOX_UNITS[b];
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << (d - 1);
      const found = [];
      let rowBit = 0;
      let colBit = 0;
      for (let k = 0; k < 9; k++) {
        const cell = boxCells[k];
        if (cands[cell] & bit) {
          found.push(cell);
          rowBit |= 1 << ROW_OF[cell];
          colBit |= 1 << COL_OF[cell];
        }
      }
      if (found.length < 2) continue;

      if (BIT_COUNT[rowBit] === 1) {
        const r = ROW_OF[found[0]];
        const rowCells = ROW_UNITS[r];
        const elims = [];
        for (let k = 0; k < 9; k++) {
          const cell = rowCells[k];
          if (BOX_OF[cell] !== b && (cands[cell] & bit)) {
            elims.push({ cell, digits: [d] });
          }
        }
        if (elims.length > 0) {
          return {
            technique: 'Locked Candidates',
            techniqueVi: TECHNIQUE_NAMES_VI['Locked Candidates'],
            level: 2,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: found,
            relatedCells: Array.from(rowCells),
            areaLabel: `Khối ${b + 1} và Hàng ${r + 1}`,
            explanation: `Trong khối ${b + 1}, mọi vị trí có thể của số ${d} đều nằm trên hàng ${r + 1} (${formatCellList(found)}), nên loại số ${d} khỏi các ô khác trên hàng ${r + 1} (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }

      if (BIT_COUNT[colBit] === 1) {
        const c = COL_OF[found[0]];
        const colCells = COL_UNITS[c];
        const elims = [];
        for (let k = 0; k < 9; k++) {
          const cell = colCells[k];
          if (BOX_OF[cell] !== b && (cands[cell] & bit)) {
            elims.push({ cell, digits: [d] });
          }
        }
        if (elims.length > 0) {
          return {
            technique: 'Locked Candidates',
            techniqueVi: TECHNIQUE_NAMES_VI['Locked Candidates'],
            level: 2,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: found,
            relatedCells: Array.from(colCells),
            areaLabel: `Khối ${b + 1} và Cột ${c + 1}`,
            explanation: `Trong khối ${b + 1}, mọi vị trí có thể của số ${d} đều nằm trên cột ${c + 1} (${formatCellList(found)}), nên loại số ${d} khỏi các ô khác trên cột ${c + 1} (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }
    }
  }

  // Part B: Claiming (Row/Col -> Box)
  for (let u = 0; u < 18; u++) {
    const unit = UNITS[u]; // 0..8 rows, 9..17 cols
    const lineCells = unit.cells;
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << (d - 1);
      const found = [];
      let boxBit = 0;
      for (let k = 0; k < 9; k++) {
        const cell = lineCells[k];
        if (cands[cell] & bit) {
          found.push(cell);
          boxBit |= 1 << BOX_OF[cell];
        }
      }
      if (found.length < 2) continue;

      if (BIT_COUNT[boxBit] === 1) {
        const b = BOX_OF[found[0]];
        const boxCells = BOX_UNITS[b];
        const elims = [];
        for (let k = 0; k < 9; k++) {
          const cell = boxCells[k];
          const inLine = unit.type === 'row' ? ROW_OF[cell] === unit.index : COL_OF[cell] === unit.index;
          if (!inLine && (cands[cell] & bit)) {
            elims.push({ cell, digits: [d] });
          }
        }
        if (elims.length > 0) {
          return {
            technique: 'Locked Candidates',
            techniqueVi: TECHNIQUE_NAMES_VI['Locked Candidates'],
            level: 2,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: found,
            relatedCells: Array.from(boxCells),
            areaLabel: `${unitNameCapVi(unit)} và Khối ${b + 1}`,
            explanation: `Trên ${unitNameVi(unit)}, mọi vị trí có thể của số ${d} đều nằm trong khối ${b + 1} (${formatCellList(found)}), nên loại số ${d} khỏi phần còn lại của khối ${b + 1} (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }
    }
  }

  return null;
}

// #4 Naked Pair (Level 2)
function findNakedPair(grid, cands) {
  for (let u = 0; u < 27; u++) {
    const unit = UNITS[u];
    const cells = unit.cells;
    const bivalue = [];
    for (let k = 0; k < 9; k++) {
      const cell = cells[k];
      if (BIT_COUNT[cands[cell]] === 2) bivalue.push(cell);
    }
    if (bivalue.length < 2) continue;

    for (let i = 0; i < bivalue.length; i++) {
      const c1 = bivalue[i];
      const m1 = cands[c1];
      for (let j = i + 1; j < bivalue.length; j++) {
        const c2 = bivalue[j];
        if (cands[c2] !== m1) continue;

        const elims = [];
        for (let k = 0; k < 9; k++) {
          const cell = cells[k];
          if (cell === c1 || cell === c2) continue;
          const overlap = cands[cell] & m1;
          if (overlap) {
            elims.push({ cell, digits: MASK_TO_DIGITS[overlap].slice() });
          }
        }
        if (elims.length > 0) {
          const pairDigits = MASK_TO_DIGITS[m1];
          return {
            technique: 'Naked Pair',
            techniqueVi: TECHNIQUE_NAMES_VI['Naked Pair'],
            level: 2,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: [c1, c2],
            relatedCells: Array.from(cells),
            areaLabel: unitNameCapVi(unit),
            explanation: `Trong ${unitNameVi(unit)}, hai ô ${cellShort(c1)} và ${cellShort(c2)} chỉ có cặp ứng viên {${formatDigitList(pairDigits)}}, nên loại ${formatDigitList(pairDigits)} khỏi các ô khác của ${unitNameVi(unit)} (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }
    }
  }
  return null;
}

// #5 Hidden Pair (Level 2)
function findHiddenPair(grid, cands) {
  for (let u = 0; u < 27; u++) {
    const unit = UNITS[u];
    const cells = unit.cells;
    const digitPos = new Uint16Array(10);
    const candidatesDigits = [];

    for (let d = 1; d <= 9; d++) {
      const bit = 1 << (d - 1);
      let posMask = 0;
      for (let k = 0; k < 9; k++) {
        if (cands[cells[k]] & bit) posMask |= 1 << k;
      }
      digitPos[d] = posMask;
      if (BIT_COUNT[posMask] === 2) candidatesDigits.push(d);
    }

    if (candidatesDigits.length < 2) continue;

    for (let i = 0; i < candidatesDigits.length; i++) {
      const d1 = candidatesDigits[i];
      const p1 = digitPos[d1];
      for (let j = i + 1; j < candidatesDigits.length; j++) {
        const d2 = candidatesDigits[j];
        if (digitPos[d2] !== p1) continue;

        const pairCells = [];
        for (let k = 0; k < 9; k++) {
          if (p1 & (1 << k)) pairCells.push(cells[k]);
        }
        const keepMask = (1 << (d1 - 1)) | (1 << (d2 - 1));
        const elims = [];
        for (const cell of pairCells) {
          const removeMask = cands[cell] & ~keepMask;
          if (removeMask) {
            elims.push({ cell, digits: MASK_TO_DIGITS[removeMask].slice() });
          }
        }
        if (elims.length > 0) {
          return {
            technique: 'Hidden Pair',
            techniqueVi: TECHNIQUE_NAMES_VI['Hidden Pair'],
            level: 2,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: pairCells,
            relatedCells: Array.from(cells),
            areaLabel: unitNameCapVi(unit),
            explanation: `Trong ${unitNameVi(unit)}, hai số ${d1} và ${d2} chỉ xuất hiện ở đúng hai ô ${formatCellList(pairCells)}, nên loại mọi ứng viên khác khỏi hai ô này.`,
          };
        }
      }
    }
  }
  return null;
}

// #6 Naked Triple (Level 3)
function findNakedTriple(grid, cands) {
  for (let u = 0; u < 27; u++) {
    const unit = UNITS[u];
    const cells = unit.cells;
    const eligible = [];
    for (let k = 0; k < 9; k++) {
      const cell = cells[k];
      const cnt = BIT_COUNT[cands[cell]];
      if (cnt === 2 || cnt === 3) eligible.push(cell);
    }
    if (eligible.length < 3) continue;

    for (let i = 0; i < eligible.length; i++) {
      const c1 = eligible[i];
      const m1 = cands[c1];
      for (let j = i + 1; j < eligible.length; j++) {
        const c2 = eligible[j];
        const m12 = m1 | cands[c2];
        if (BIT_COUNT[m12] > 3) continue;
        for (let l = j + 1; l < eligible.length; l++) {
          const c3 = eligible[l];
          const union = m12 | cands[c3];
          if (BIT_COUNT[union] !== 3) continue;

          const elims = [];
          for (let k = 0; k < 9; k++) {
            const cell = cells[k];
            if (cell === c1 || cell === c2 || cell === c3) continue;
            const overlap = cands[cell] & union;
            if (overlap) {
              elims.push({ cell, digits: MASK_TO_DIGITS[overlap].slice() });
            }
          }
          if (elims.length > 0) {
            const digits = MASK_TO_DIGITS[union];
            return {
              technique: 'Naked Triple',
              techniqueVi: TECHNIQUE_NAMES_VI['Naked Triple'],
              level: 3,
              action: 'eliminate',
              placements: [],
              eliminations: elims,
              focusCells: [c1, c2, c3],
              relatedCells: Array.from(cells),
              areaLabel: unitNameCapVi(unit),
              explanation: `Trong ${unitNameVi(unit)}, ba ô ${formatCellList([c1, c2, c3])} chỉ dùng bộ ba ứng viên {${formatDigitList(digits)}}, nên loại các số này khỏi những ô khác của ${unitNameVi(unit)} (${formatCellList(elims.map((e) => e.cell))}).`,
            };
          }
        }
      }
    }
  }
  return null;
}

// #7 Hidden Triple (Level 3)
function findHiddenTriple(grid, cands) {
  for (let u = 0; u < 27; u++) {
    const unit = UNITS[u];
    const cells = unit.cells;
    const digitPos = new Uint16Array(10);
    const eligibleDigits = [];

    for (let d = 1; d <= 9; d++) {
      const bit = 1 << (d - 1);
      let posMask = 0;
      for (let k = 0; k < 9; k++) {
        if (cands[cells[k]] & bit) posMask |= 1 << k;
      }
      digitPos[d] = posMask;
      const cnt = BIT_COUNT[posMask];
      if (cnt === 2 || cnt === 3) eligibleDigits.push(d);
    }

    if (eligibleDigits.length < 3) continue;

    for (let i = 0; i < eligibleDigits.length; i++) {
      const d1 = eligibleDigits[i];
      const p1 = digitPos[d1];
      for (let j = i + 1; j < eligibleDigits.length; j++) {
        const d2 = eligibleDigits[j];
        const p12 = p1 | digitPos[d2];
        if (BIT_COUNT[p12] > 3) continue;
        for (let l = j + 1; l < eligibleDigits.length; l++) {
          const d3 = eligibleDigits[l];
          const posUnion = p12 | digitPos[d3];
          if (BIT_COUNT[posUnion] !== 3) continue;

          const tripleCells = [];
          for (let k = 0; k < 9; k++) {
            if (posUnion & (1 << k)) tripleCells.push(cells[k]);
          }
          const keepMask = (1 << (d1 - 1)) | (1 << (d2 - 1)) | (1 << (d3 - 1));
          const elims = [];
          for (const cell of tripleCells) {
            const removeMask = cands[cell] & ~keepMask;
            if (removeMask) {
              elims.push({ cell, digits: MASK_TO_DIGITS[removeMask].slice() });
            }
          }
          if (elims.length > 0) {
            return {
              technique: 'Hidden Triple',
              techniqueVi: TECHNIQUE_NAMES_VI['Hidden Triple'],
              level: 3,
              action: 'eliminate',
              placements: [],
              eliminations: elims,
              focusCells: tripleCells,
              relatedCells: Array.from(cells),
              areaLabel: unitNameCapVi(unit),
              explanation: `Trong ${unitNameVi(unit)}, ba số ${d1}, ${d2}, ${d3} chỉ xuất hiện trong ba ô ${formatCellList(tripleCells)}, nên loại mọi ứng viên khác khỏi ba ô đó.`,
            };
          }
        }
      }
    }
  }
  return null;
}

// #8 X-Wing (Level 3)
function findXWing(grid, cands) {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << (d - 1);

    // Row-based X-Wing
    const rowCols = [];
    for (let r = 0; r < 9; r++) {
      let mask = 0;
      for (let c = 0; c < 9; c++) {
        if (cands[r * 9 + c] & bit) mask |= 1 << c;
      }
      if (BIT_COUNT[mask] === 2) rowCols.push({ r, mask });
    }
    for (let i = 0; i < rowCols.length; i++) {
      for (let j = i + 1; j < rowCols.length; j++) {
        if (rowCols[i].mask !== rowCols[j].mask) continue;
        const r1 = rowCols[i].r;
        const r2 = rowCols[j].r;
        const cols = [];
        for (let c = 0; c < 9; c++) {
          if (rowCols[i].mask & (1 << c)) cols.push(c);
        }
        const [c1, c2] = cols;
        const elims = [];
        for (let r = 0; r < 9; r++) {
          if (r === r1 || r === r2) continue;
          if (cands[r * 9 + c1] & bit) elims.push({ cell: r * 9 + c1, digits: [d] });
          if (cands[r * 9 + c2] & bit) elims.push({ cell: r * 9 + c2, digits: [d] });
        }
        if (elims.length > 0) {
          const corners = [r1 * 9 + c1, r1 * 9 + c2, r2 * 9 + c1, r2 * 9 + c2];
          return {
            technique: 'X-Wing',
            techniqueVi: TECHNIQUE_NAMES_VI['X-Wing'],
            level: 3,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: corners,
            relatedCells: [...ROW_UNITS[r1], ...ROW_UNITS[r2], ...COL_UNITS[c1], ...COL_UNITS[c2]],
            areaLabel: `Hàng ${r1 + 1}, ${r2 + 1} và Cột ${c1 + 1}, ${c2 + 1}`,
            explanation: `Với số ${d}, ở hàng ${r1 + 1} và hàng ${r2 + 1} số ${d} chỉ nằm tại cột ${c1 + 1} và cột ${c2 + 1} (X-Wing), nên loại số ${d} khỏi các ô khác trên cột ${c1 + 1} và cột ${c2 + 1} (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }
    }

    // Column-based X-Wing
    const colRows = [];
    for (let c = 0; c < 9; c++) {
      let mask = 0;
      for (let r = 0; r < 9; r++) {
        if (cands[r * 9 + c] & bit) mask |= 1 << r;
      }
      if (BIT_COUNT[mask] === 2) colRows.push({ c, mask });
    }
    for (let i = 0; i < colRows.length; i++) {
      for (let j = i + 1; j < colRows.length; j++) {
        if (colRows[i].mask !== colRows[j].mask) continue;
        const c1 = colRows[i].c;
        const c2 = colRows[j].c;
        const rows = [];
        for (let r = 0; r < 9; r++) {
          if (colRows[i].mask & (1 << r)) rows.push(r);
        }
        const [r1, r2] = rows;
        const elims = [];
        for (let c = 0; c < 9; c++) {
          if (c === c1 || c === c2) continue;
          if (cands[r1 * 9 + c] & bit) elims.push({ cell: r1 * 9 + c, digits: [d] });
          if (cands[r2 * 9 + c] & bit) elims.push({ cell: r2 * 9 + c, digits: [d] });
        }
        if (elims.length > 0) {
          const corners = [r1 * 9 + c1, r2 * 9 + c1, r1 * 9 + c2, r2 * 9 + c2];
          return {
            technique: 'X-Wing',
            techniqueVi: TECHNIQUE_NAMES_VI['X-Wing'],
            level: 3,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: corners,
            relatedCells: [...COL_UNITS[c1], ...COL_UNITS[c2], ...ROW_UNITS[r1], ...ROW_UNITS[r2]],
            areaLabel: `Cột ${c1 + 1}, ${c2 + 1} và Hàng ${r1 + 1}, ${r2 + 1}`,
            explanation: `Với số ${d}, ở cột ${c1 + 1} và cột ${c2 + 1} số ${d} chỉ nằm tại hàng ${r1 + 1} và hàng ${r2 + 1} (X-Wing), nên loại số ${d} khỏi các ô khác trên hàng ${r1 + 1} và hàng ${r2 + 1} (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }
    }
  }
  return null;
}

// #9 XY-Wing (Level 3)
function findXYWing(grid, cands) {
  const bivalue = [];
  for (let cell = 0; cell < 81; cell++) {
    if (BIT_COUNT[cands[cell]] === 2) bivalue.push(cell);
  }
  if (bivalue.length < 3) return null;

  for (let i = 0; i < bivalue.length; i++) {
    const pivot = bivalue[i];
    const pMask = cands[pivot];
    const [x, y] = MASK_TO_DIGITS[pMask];
    const xBit = 1 << (x - 1);
    const yBit = 1 << (y - 1);

    const wingsX = [];
    const wingsY = [];
    const peers = PEERS[pivot];
    for (let k = 0; k < peers.length; k++) {
      const w = peers[k];
      const wMask = cands[w];
      if (BIT_COUNT[wMask] !== 2) continue;
      const shared = wMask & pMask;
      if (shared === xBit) wingsX.push(w);
      else if (shared === yBit) wingsY.push(w);
    }

    for (let a = 0; a < wingsX.length; a++) {
      const w1 = wingsX[a];
      const zBit = cands[w1] & ~pMask;
      for (let b = 0; b < wingsY.length; b++) {
        const w2 = wingsY[b];
        if ((cands[w2] & ~pMask) !== zBit) continue;

        const z = MASK_TO_DIGIT[zBit];
        const elims = [];
        const w1Peers = PEERS[w1];
        for (let k = 0; k < w1Peers.length; k++) {
          const target = w1Peers[k];
          if (target === pivot || target === w2) continue;
          if ((cands[target] & zBit) && sees(target, w2)) {
            elims.push({ cell: target, digits: [z] });
          }
        }
        if (elims.length > 0) {
          return {
            technique: 'XY-Wing',
            techniqueVi: TECHNIQUE_NAMES_VI['XY-Wing'],
            level: 3,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: [pivot, w1, w2],
            relatedCells: [pivot, w1, w2, ...elims.map((e) => e.cell)],
            areaLabel: `Trục ${cellShort(pivot)} và hai cánh ${cellShort(w1)}, ${cellShort(w2)}`,
            explanation: `Ô trục ${cellShort(pivot)} {${x},${y}} thấy hai cánh ${cellShort(w1)} {${x},${z}} và ${cellShort(w2)} {${y},${z}} (XY-Wing). Dù ${cellShort(pivot)} là ${x} hay ${y}, ít nhất một cánh phải là ${z}, nên loại ${z} khỏi các ô thấy cả hai cánh (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }
    }
  }
  return null;
}

// #10 Swordfish (Level 4)
function findSwordfish(grid, cands) {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << (d - 1);

    // Row-based Swordfish
    const rowCols = [];
    for (let r = 0; r < 9; r++) {
      let mask = 0;
      for (let c = 0; c < 9; c++) {
        if (cands[r * 9 + c] & bit) mask |= 1 << c;
      }
      const cnt = BIT_COUNT[mask];
      if (cnt === 2 || cnt === 3) rowCols.push({ r, mask });
    }
    for (let i = 0; i < rowCols.length; i++) {
      for (let j = i + 1; j < rowCols.length; j++) {
        const m12 = rowCols[i].mask | rowCols[j].mask;
        if (BIT_COUNT[m12] > 3) continue;
        for (let l = j + 1; l < rowCols.length; l++) {
          const unionCols = m12 | rowCols[l].mask;
          if (BIT_COUNT[unionCols] !== 3) continue;

          const r1 = rowCols[i].r;
          const r2 = rowCols[j].r;
          const r3 = rowCols[l].r;
          const cols = [];
          for (let c = 0; c < 9; c++) {
            if (unionCols & (1 << c)) cols.push(c);
          }

          const elims = [];
          for (let r = 0; r < 9; r++) {
            if (r === r1 || r === r2 || r === r3) continue;
            for (const c of cols) {
              if (cands[r * 9 + c] & bit) elims.push({ cell: r * 9 + c, digits: [d] });
            }
          }
          if (elims.length > 0) {
            const focus = [];
            for (const r of [r1, r2, r3]) {
              for (const c of cols) {
                if (cands[r * 9 + c] & bit) focus.push(r * 9 + c);
              }
            }
            return {
              technique: 'Swordfish',
              techniqueVi: TECHNIQUE_NAMES_VI['Swordfish'],
              level: 4,
              action: 'eliminate',
              placements: [],
              eliminations: elims,
              focusCells: focus,
              relatedCells: [
                ...ROW_UNITS[r1],
                ...ROW_UNITS[r2],
                ...ROW_UNITS[r3],
                ...COL_UNITS[cols[0]],
                ...COL_UNITS[cols[1]],
                ...COL_UNITS[cols[2]],
              ],
              areaLabel: `Hàng ${r1 + 1}, ${r2 + 1}, ${r3 + 1} và Cột ${cols.map((c) => c + 1).join(', ')}`,
              explanation: `Với số ${d}, trên các hàng ${r1 + 1}, ${r2 + 1}, ${r3 + 1}, số ${d} chỉ nằm trong ba cột ${cols.map((c) => c + 1).join(', ')} (Swordfish), nên loại ${d} khỏi các hàng khác của ba cột đó (${formatCellList(elims.map((e) => e.cell))}).`,
            };
          }
        }
      }
    }

    // Column-based Swordfish
    const colRows = [];
    for (let c = 0; c < 9; c++) {
      let mask = 0;
      for (let r = 0; r < 9; r++) {
        if (cands[r * 9 + c] & bit) mask |= 1 << r;
      }
      const cnt = BIT_COUNT[mask];
      if (cnt === 2 || cnt === 3) colRows.push({ c, mask });
    }
    for (let i = 0; i < colRows.length; i++) {
      for (let j = i + 1; j < colRows.length; j++) {
        const m12 = colRows[i].mask | colRows[j].mask;
        if (BIT_COUNT[m12] > 3) continue;
        for (let l = j + 1; l < colRows.length; l++) {
          const unionRows = m12 | colRows[l].mask;
          if (BIT_COUNT[unionRows] !== 3) continue;

          const c1 = colRows[i].c;
          const c2 = colRows[j].c;
          const c3 = colRows[l].c;
          const rows = [];
          for (let r = 0; r < 9; r++) {
            if (unionRows & (1 << r)) rows.push(r);
          }

          const elims = [];
          for (let c = 0; c < 9; c++) {
            if (c === c1 || c === c2 || c === c3) continue;
            for (const r of rows) {
              if (cands[r * 9 + c] & bit) elims.push({ cell: r * 9 + c, digits: [d] });
            }
          }
          if (elims.length > 0) {
            const focus = [];
            for (const c of [c1, c2, c3]) {
              for (const r of rows) {
                if (cands[r * 9 + c] & bit) focus.push(r * 9 + c);
              }
            }
            return {
              technique: 'Swordfish',
              techniqueVi: TECHNIQUE_NAMES_VI['Swordfish'],
              level: 4,
              action: 'eliminate',
              placements: [],
              eliminations: elims,
              focusCells: focus,
              relatedCells: [
                ...COL_UNITS[c1],
                ...COL_UNITS[c2],
                ...COL_UNITS[c3],
                ...ROW_UNITS[rows[0]],
                ...ROW_UNITS[rows[1]],
                ...ROW_UNITS[rows[2]],
              ],
              areaLabel: `Cột ${c1 + 1}, ${c2 + 1}, ${c3 + 1} và Hàng ${rows.map((r) => r + 1).join(', ')}`,
              explanation: `Với số ${d}, trên các cột ${c1 + 1}, ${c2 + 1}, ${c3 + 1}, số ${d} chỉ nằm trong ba hàng ${rows.map((r) => r + 1).join(', ')} (Swordfish), nên loại ${d} khỏi các cột khác của ba hàng đó (${formatCellList(elims.map((e) => e.cell))}).`,
            };
          }
        }
      }
    }
  }
  return null;
}

// #11 XYZ-Wing (Level 4)
function findXYZWing(grid, cands) {
  for (let pivot = 0; pivot < 81; pivot++) {
    const pMask = cands[pivot];
    if (BIT_COUNT[pMask] !== 3) continue;

    const wings = [];
    const peers = PEERS[pivot];
    for (let k = 0; k < peers.length; k++) {
      const w = peers[k];
      const wMask = cands[w];
      if (BIT_COUNT[wMask] === 2 && (wMask & pMask) === wMask) {
        wings.push(w);
      }
    }
    if (wings.length < 2) continue;

    for (let i = 0; i < wings.length; i++) {
      const w1 = wings[i];
      const m1 = cands[w1];
      for (let j = i + 1; j < wings.length; j++) {
        const w2 = wings[j];
        const m2 = cands[w2];
        if ((m1 | m2) !== pMask) continue;
        const zBit = m1 & m2;
        if (BIT_COUNT[zBit] !== 1) continue;

        const z = MASK_TO_DIGIT[zBit];
        const elims = [];
        for (let k = 0; k < peers.length; k++) {
          const target = peers[k];
          if (target === w1 || target === w2) continue;
          if ((cands[target] & zBit) && sees(target, w1) && sees(target, w2)) {
            elims.push({ cell: target, digits: [z] });
          }
        }
        if (elims.length > 0) {
          const pDigits = MASK_TO_DIGITS[pMask];
          const w1Digits = MASK_TO_DIGITS[m1];
          const w2Digits = MASK_TO_DIGITS[m2];
          return {
            technique: 'XYZ-Wing',
            techniqueVi: TECHNIQUE_NAMES_VI['XYZ-Wing'],
            level: 4,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: [pivot, w1, w2],
            relatedCells: [pivot, w1, w2, ...elims.map((e) => e.cell)],
            areaLabel: `Trục ${cellShort(pivot)} và hai cánh ${cellShort(w1)}, ${cellShort(w2)}`,
            explanation: `Ô trục ${cellShort(pivot)} {${formatDigitList(pDigits)}} thấy hai cánh ${cellShort(w1)} {${formatDigitList(w1Digits)}} và ${cellShort(w2)} {${formatDigitList(w2Digits)}} (XYZ-Wing). Ít nhất một trong ba ô phải là ${z}, nên loại ${z} khỏi các ô thấy cả ba ô (${formatCellList(elims.map((e) => e.cell))}).`,
          };
        }
      }
    }
  }
  return null;
}

// #12 Simple Colouring (Level 4)
function findSimpleColouring(grid, cands) {
  for (let d = 1; d <= 9; d++) {
    const bit = 1 << (d - 1);
    const adj = Array.from({ length: 81 }, () => []);
    let hasAnyEdge = false;

    // Connect pairs that are the ONLY 2 positions of digit d in a unit
    for (let u = 0; u < 27; u++) {
      const cells = UNITS[u].cells;
      let first = -1;
      let second = -1;
      let count = 0;
      for (let k = 0; k < 9; k++) {
        const cell = cells[k];
        if (cands[cell] & bit) {
          count++;
          if (count === 1) first = cell;
          else if (count === 2) second = cell;
          else break;
        }
      }
      if (count === 2) {
        if (!adj[first].includes(second)) adj[first].push(second);
        if (!adj[second].includes(first)) adj[second].push(first);
        hasAnyEdge = true;
      }
    }

    if (!hasAnyEdge) continue;

    const color = new Int8Array(81).fill(-1);
    const compId = new Int8Array(81).fill(-1);
    let nextComp = 0;

    for (let start = 0; start < 81; start++) {
      if (adj[start].length === 0 || color[start] !== -1) continue;

      const cid = nextComp++;
      const group0 = [];
      const group1 = [];
      const queue = [start];
      color[start] = 0;
      compId[start] = cid;

      for (let head = 0; head < queue.length; head++) {
        const cur = queue[head];
        const curColor = color[cur];
        if (curColor === 0) group0.push(cur);
        else group1.push(cur);

        const neighbors = adj[cur];
        for (let k = 0; k < neighbors.length; k++) {
          const nxt = neighbors[k];
          if (color[nxt] === -1) {
            color[nxt] = 1 - curColor;
            compId[nxt] = cid;
            queue.push(nxt);
          }
        }
      }

      // Rule (a): Two cells of the same color see each other -> eliminate d from ALL cells of that color
      for (const [grp, grpLabel] of [
        [group0, 'màu 1'],
        [group1, 'màu 2'],
      ]) {
        let conflictPair = null;
        for (let i = 0; i < grp.length && !conflictPair; i++) {
          for (let j = i + 1; j < grp.length; j++) {
            if (sees(grp[i], grp[j])) {
              conflictPair = [grp[i], grp[j]];
              break;
            }
          }
        }
        if (conflictPair) {
          const elims = grp.map((cell) => ({ cell, digits: [d] }));
          return {
            technique: 'Simple Colouring',
            techniqueVi: TECHNIQUE_NAMES_VI['Simple Colouring'],
            level: 4,
            action: 'eliminate',
            placements: [],
            eliminations: elims,
            focusCells: conflictPair,
            relatedCells: [...group0, ...group1],
            colorGroups: { color0: group0, color1: group1 },
            areaLabel: `Chuỗi liên kết mạnh của số ${d}`,
            explanation: `Tô 2 màu chuỗi liên kết mạnh của số ${d}: hai ô cùng ${grpLabel} là ${cellShort(conflictPair[0])} và ${cellShort(conflictPair[1])} thấy nhau nên màu này sai. Loại số ${d} khỏi tất cả các ô ${grpLabel} (${formatCellList(grp)}).`,
          };
        }
      }

      // Rule (b): Cell outside component sees both colors -> eliminate d from that cell
      const elims = [];
      for (let cell = 0; cell < 81; cell++) {
        if (compId[cell] === cid) continue;
        if (!(cands[cell] & bit)) continue;

        let sees0 = false;
        for (let i = 0; i < group0.length; i++) {
          if (sees(cell, group0[i])) {
            sees0 = true;
            break;
          }
        }
        if (!sees0) continue;

        let sees1 = false;
        for (let i = 0; i < group1.length; i++) {
          if (sees(cell, group1[i])) {
            sees1 = true;
            break;
          }
        }
        if (sees1) {
          elims.push({ cell, digits: [d] });
        }
      }

      if (elims.length > 0) {
        return {
          technique: 'Simple Colouring',
          techniqueVi: TECHNIQUE_NAMES_VI['Simple Colouring'],
          level: 4,
          action: 'eliminate',
          placements: [],
          eliminations: elims,
          focusCells: [...group0, ...group1],
          relatedCells: [...group0, ...group1, ...elims.map((e) => e.cell)],
          colorGroups: { color0: group0, color1: group1 },
          areaLabel: `Chuỗi liên kết mạnh của số ${d}`,
          explanation: `Tô 2 màu chuỗi liên kết mạnh của số ${d}: một trong hai màu chắc chắn đúng, nên mọi ô ngoài cụm thấy cả hai màu (${formatCellList(elims.map((e) => e.cell))}) đều không thể chứa số ${d}.`,
        };
      }
    }
  }
  return null;
}

const TECHNIQUES = [
  { name: 'Naked Single', level: 1, find: findNakedSingle },
  { name: 'Hidden Single', level: 1, find: findHiddenSingle },
  { name: 'Locked Candidates', level: 2, find: findLockedCandidates },
  { name: 'Naked Pair', level: 2, find: findNakedPair },
  { name: 'Hidden Pair', level: 2, find: findHiddenPair },
  { name: 'Naked Triple', level: 3, find: findNakedTriple },
  { name: 'Hidden Triple', level: 3, find: findHiddenTriple },
  { name: 'X-Wing', level: 3, find: findXWing },
  { name: 'XY-Wing', level: 3, find: findXYWing },
  { name: 'Swordfish', level: 4, find: findSwordfish },
  { name: 'XYZ-Wing', level: 4, find: findXYZWing },
  { name: 'Simple Colouring', level: 4, find: findSimpleColouring },
];

// ---------------- Logical Solver, Grader & Hint ----------------

function findNextStep(grid, cands, maxLevel = 4) {
  for (let i = 0; i < TECHNIQUES.length; i++) {
    const tech = TECHNIQUES[i];
    if (tech.level > maxLevel) break;
    const step = tech.find(grid, cands);
    if (step) return step;
  }
  return null;
}

function solveLogically(inputGrid, maxLevel = 4) {
  const g = parseGrid(inputGrid);
  if (!g) {
    return { solved: false, grid: null, steps: [], maxLevelUsed: 0, techniquesUsed: [] };
  }
  const cands = computeCandidates(g);
  if (!cands) {
    return { solved: false, grid: g, steps: [], maxLevelUsed: 0, techniquesUsed: [] };
  }

  let remaining = 0;
  for (let i = 0; i < 81; i++) {
    if (g[i] === 0) {
      if (cands[i] === 0) {
        return { solved: false, grid: g, steps: [], maxLevelUsed: 0, techniquesUsed: [] };
      }
      remaining++;
    }
  }

  const steps = [];
  let maxLevelUsed = 0;
  const usedSet = new Set();

  while (remaining > 0) {
    const step = findNextStep(g, cands, maxLevel);
    if (!step) break;

    applyStep(g, cands, step);
    steps.push(step);
    if (step.level > maxLevelUsed) maxLevelUsed = step.level;
    usedSet.add(step.technique);

    if (step.action === 'place') {
      remaining -= step.placements.length;
    }

    // Sanity check: any empty cell with 0 candidates means contradiction
    let contradiction = false;
    for (let i = 0; i < 81; i++) {
      if (g[i] === 0 && cands[i] === 0) {
        contradiction = true;
        break;
      }
    }
    if (contradiction) {
      return {
        solved: false,
        grid: g,
        steps,
        maxLevelUsed,
        techniquesUsed: Array.from(usedSet),
      };
    }
  }

  const solved = remaining === 0 && !hasConflicts(g);
  return {
    solved,
    grid: g,
    steps,
    maxLevelUsed: solved ? (maxLevelUsed || 1) : maxLevelUsed,
    techniquesUsed: Array.from(usedSet),
  };
}

function gradePuzzle(grid) {
  const g = parseGrid(grid);
  if (!g) return null;
  if (countSolutions(g, 2) !== 1) return null;
  const res = solveLogically(g, 4);
  if (!res.solved) return null;
  return res.maxLevelUsed;
}

function getHint(inputGrid, candidates = null) {
  const g = parseGrid(inputGrid);
  if (!g) return null;

  const baseCands = computeCandidates(g);
  if (!baseCands) return null; // Grid currently has rule conflicts

  const effectiveCands = new Uint16Array(81);
  if (candidates && candidates.length === 81) {
    for (let i = 0; i < 81; i++) {
      if (g[i] === 0) {
        effectiveCands[i] = baseCands[i] & (Number(candidates[i]) & ALL_MASK);
        if (effectiveCands[i] === 0) {
          // Guard against stale/corrupt candidate mask
          effectiveCands[i] = baseCands[i];
        }
      } else {
        effectiveCands[i] = 0;
      }
    }
  } else {
    effectiveCands.set(baseCands);
  }

  return findNextStep(g, effectiveCands, 4);
}

// ---------------- Puzzle Generator (180° Symmetric, Exact Level) ----------------

function generateSolvedGrid(rng) {
  const grid = new Uint8Array(81);
  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);
  const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  function dfs(cell) {
    if (cell === 81) return true;
    const r = ROW_OF[cell];
    const c = COL_OF[cell];
    const b = BOX_OF[cell];
    const used = rowMask[r] | colMask[c] | boxMask[b];

    // Copy & shuffle 1..9 for randomized solution generation
    const order = digits.slice();
    shuffleInPlace(order, rng);

    for (let i = 0; i < 9; i++) {
      const d = order[i];
      const bit = 1 << (d - 1);
      if (used & bit) continue;
      grid[cell] = d;
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;
      if (dfs(cell + 1)) return true;
      grid[cell] = 0;
      rowMask[r] ^= bit;
      colMask[c] ^= bit;
      boxMask[b] ^= bit;
    }
    return false;
  }

  dfs(0);
  return Array.from(grid);
}

function digSymmetricPuzzle(minClues, rng) {
  const solution = generateSolvedGrid(rng);
  const puzzle = solution.slice();
  const groups = SYMMETRY_GROUPS.slice();
  shuffleInPlace(groups, rng);

  let clues = 81;
  for (let i = 0; i < groups.length; i++) {
    if (clues <= minClues) break;
    const grp = groups[i];
    if (clues - grp.length < minClues) continue;

    if (grp.length === 1) {
      const idx = grp[0];
      const prev = puzzle[idx];
      puzzle[idx] = 0;
      if (countSolutions(puzzle, 2) === 1) {
        clues -= 1;
      } else {
        puzzle[idx] = prev;
      }
    } else {
      const [a, b] = grp;
      const prevA = puzzle[a];
      const prevB = puzzle[b];
      puzzle[a] = 0;
      puzzle[b] = 0;
      if (countSolutions(puzzle, 2) === 1) {
        clues -= 2;
      } else {
        puzzle[a] = prevA;
        puzzle[b] = prevB;
      }
    }
  }

  return { puzzle, solution, clues };
}

function generatePuzzle(level, rng = Math.random, options = {}) {
  const targetLevel = Number(level);
  if (!Number.isInteger(targetLevel) || targetLevel < 1 || targetLevel > 4) {
    throw new Error(`Invalid Sudoku difficulty level: ${level}`);
  }
  const minClues = targetLevel === 1 ? 36 : 26;
  const maxAttempts = options.maxAttempts || 100000;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { puzzle, solution, clues } = digSymmetricPuzzle(minClues, rng);
    const res = solveLogically(puzzle, 4);
    if (!res.solved) continue;
    if (res.maxLevelUsed !== targetLevel) continue;

    // Double-check uniqueness and exact level
    if (countSolutions(puzzle, 2) !== 1) continue;

    return {
      puzzle,
      solution,
      level: targetLevel,
      clues,
      techniques: res.techniquesUsed,
      attempts: attempt,
    };
  }

  throw new Error(`Failed to generate Sudoku puzzle for level ${targetLevel} within ${maxAttempts} attempts`);
}

module.exports = {
  ALL_MASK,
  ROW_OF,
  COL_OF,
  BOX_OF,
  UNITS,
  PEERS,
  BIT_COUNT,
  MASK_TO_DIGIT,
  MASK_TO_DIGITS,
  LEVEL_NAMES_VI,
  TECHNIQUE_NAMES_VI,
  sees,
  createRng,
  parseGrid,
  gridToString,
  isSymmetric180,
  hasConflicts,
  isValidCompletedGrid,
  computeCandidates,
  countSolutions,
  solveBacktrack,
  solveLogically,
  gradePuzzle,
  generatePuzzle,
  digSymmetricPuzzle,
  getHint,
  applyStep,
  // Export individual finders for targeted unit testing
  techniques: {
    findNakedSingle,
    findHiddenSingle,
    findLockedCandidates,
    findNakedPair,
    findHiddenPair,
    findNakedTriple,
    findHiddenTriple,
    findXWing,
    findXYWing,
    findSwordfish,
    findXYZWing,
    findSimpleColouring,
  },
};
