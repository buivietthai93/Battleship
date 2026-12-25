'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../server/sudokuEngine');

const {
  parseGrid,
  gridToString,
  countSolutions,
  solveLogically,
  gradePuzzle,
  generatePuzzle,
  digSymmetricPuzzle,
  getHint,
  computeCandidates,
  isSymmetric180,
  isValidCompletedGrid,
  createRng,
  techniques,
} = engine;

function maskOf(...digits) {
  let m = 0;
  for (const d of digits) m |= 1 << (d - 1);
  return m;
}

function emptyCandidates() {
  return new Uint16Array(81);
}

// ============================================================================
// 1. Independently verified sample puzzles (Section 4)
// ============================================================================

const SAMPLES = [
  {
    name: 'Mức 1',
    level: 1,
    puzzle: '806009000700000000049102000050400070090000020020003080000507140000000009000800307',
    solution: '836759214712346598549182736651428973398675421427913685983567142175234869264891357',
    requiredTechnique: null,
  },
  {
    name: 'Mức 2',
    level: 2,
    puzzle: '630009000004580090009200000000032040403000102050810000000006500020078400000400021',
    solution: '635749218214583697879261354186932745493657182752814936948126573521378469367495821',
    requiredTechnique: null,
  },
  {
    name: 'Mức 3 (cần XY-Wing)',
    level: 3,
    puzzle: '000090002070005008030028040001080020800000009040060300060240050100800090400010000',
    solution: '518794632274635918936128547691583724853472169742961385369247851127856493485319276',
    requiredTechnique: 'XY-Wing',
  },
  {
    name: 'Mức 3 (cần X-Wing)',
    level: 3,
    puzzle: '000500600000100084000028030002000847500000003389000500040850000650007000008009000',
    solution: '817543629235196784496728135162935847574281963389674512941852376653417298728369451',
    requiredTechnique: 'X-Wing',
  },
  {
    name: 'Mức 4 (cần Simple Colouring)',
    level: 4,
    puzzle: '000100006180002030600090080000800700018205640005006000040050002020300019700008000',
    solution: '397184256184562937652793481463819725918275643275436198849651372526347819731928564',
    requiredTechnique: 'Simple Colouring',
  },
];

test('5 đề mẫu kiểm chứng độc lập: đúng 1 nghiệm, đúng lời giải, đúng mức', () => {
  for (const s of SAMPLES) {
    const grid = parseGrid(s.puzzle);
    assert.equal(countSolutions(grid, 2), 1, `${s.name}: phải có đúng 1 nghiệm`);
    const solved = solveLogically(grid, 4);
    assert.equal(solved.solved, true, `${s.name}: phải giải được bằng 12 kỹ thuật`);
    assert.equal(gridToString(solved.grid), s.solution, `${s.name}: lời giải không khớp`);
    assert.equal(gradePuzzle(grid), s.level, `${s.name}: gradePuzzle phải ra mức ${s.level}`);

    if (s.level > 1) {
      const lower = solveLogically(grid, s.level - 1);
      assert.equal(lower.solved, false, `${s.name}: không được giải xong với maxLevel = ${s.level - 1}`);
    }
    if (s.requiredTechnique) {
      assert.ok(
        solved.techniquesUsed.includes(s.requiredTechnique),
        `${s.name}: phải dùng ${s.requiredTechnique}, thực tế dùng: ${solved.techniquesUsed.join(', ')}`
      );
    }
  }
});

// ============================================================================
// 2. Rejected puzzles (multiple solutions, conflicts, unsolvable by 12 techs)
// ============================================================================

test('Từ chối đề nhiều nghiệm, đề trùng số và đề vượt quá 12 kỹ thuật', () => {
  // Multiple solutions
  const multi = parseGrid(
    '004208901000500002020000800010083000040000090000160080003000070700009000201307409'
  );
  assert.equal(countSolutions(multi, 2), 2, 'Đề nhiều nghiệm phải đếm được 2');
  assert.equal(gradePuzzle(multi), null, 'gradePuzzle phải trả null cho đề nhiều nghiệm');

  // Duplicate in row
  const dupRow = parseGrid(SAMPLES[0].puzzle);
  dupRow[1] = 8; // cell 0 is already 8 in row 0
  assert.equal(countSolutions(dupRow, 2), 0, 'Đề trùng số hàng phải trả 0');

  // Duplicate in col
  const dupCol = parseGrid(SAMPLES[0].puzzle);
  dupCol[18] = 8; // cell 0 is already 8 in col 0
  assert.equal(countSolutions(dupCol, 2), 0, 'Đề trùng số cột phải trả 0');

  // Duplicate in box
  const dupBox = parseGrid(SAMPLES[0].puzzle);
  dupBox[10] = 8; // cell 0 is already 8 in box 0
  assert.equal(countSolutions(dupBox, 2), 0, 'Đề trùng số khối phải trả 0');

  // Unique solution but too hard for the 12 techniques (Arto Inkala's famous puzzle)
  const hardBeyond12 = parseGrid(
    '800000000003600000070090200050007000000045700000100030001000068008500010090000400'
  );
  assert.equal(countSolutions(hardBeyond12, 2), 1, 'Đề Arto Inkala có đúng 1 nghiệm');
  assert.equal(
    gradePuzzle(hardBeyond12),
    null,
    'Đề 1 nghiệm nhưng ngoài 12 kỹ thuật thì gradePuzzle phải trả null'
  );
});

// ============================================================================
// 3. Dedicated unit test for EACH of the 12 techniques
// ============================================================================

test('Unit test #1: Naked Single', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  cands[10] = maskOf(7);
  cands[11] = maskOf(2, 7);
  const step = techniques.findNakedSingle(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'Naked Single');
  assert.deepEqual(step.placements, [{ cell: 10, digit: 7 }]);
});

test('Unit test #2: Hidden Single', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // In row 0, digit 9 only appears at cell 4
  cands[0] = maskOf(1, 2);
  cands[4] = maskOf(1, 2, 9);
  cands[5] = maskOf(1, 2);
  const step = techniques.findHiddenSingle(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'Hidden Single');
  assert.deepEqual(step.placements, [{ cell: 4, digit: 9 }]);
});

test('Unit test #3: Locked Candidates (Pointing & Claiming)', () => {
  // Pointing: in box 0, digit 5 only at row 0 (cells 0, 2) -> eliminate 5 from cell 6 in row 0
  const grid = new Array(81).fill(0);
  const cands1 = emptyCandidates();
  cands1[0] = maskOf(5, 8);
  cands1[2] = maskOf(5, 9);
  cands1[6] = maskOf(5, 3);
  cands1[12] = maskOf(5, 4); // row 1, box 1 -> untouched
  const step1 = techniques.findLockedCandidates(grid, cands1);
  assert.ok(step1);
  assert.equal(step1.technique, 'Locked Candidates');
  assert.deepEqual(step1.eliminations, [{ cell: 6, digits: [5] }]);

  // Claiming: in row 0, digit 4 only inside box 0 (cells 0, 1) -> eliminate 4 from cell 10 (box 0, row 1)
  const cands2 = emptyCandidates();
  cands2[0] = maskOf(4, 7);
  cands2[1] = maskOf(4, 8);
  cands2[10] = maskOf(4, 9);
  cands2[19] = maskOf(4, 6);
  const step2 = techniques.findLockedCandidates(grid, cands2);
  assert.ok(step2);
  assert.equal(step2.technique, 'Locked Candidates');
  assert.deepEqual(
    step2.eliminations.sort((a, b) => a.cell - b.cell),
    [
      { cell: 10, digits: [4] },
      { cell: 19, digits: [4] },
    ]
  );
});

test('Unit test #4: Naked Pair', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  cands[0] = maskOf(2, 6);
  cands[3] = maskOf(2, 6);
  cands[4] = maskOf(2, 5, 6);
  cands[7] = maskOf(6, 9);
  cands[8] = maskOf(1, 8);
  const step = techniques.findNakedPair(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'Naked Pair');
  assert.deepEqual(step.eliminations, [
    { cell: 4, digits: [2, 6] },
    { cell: 7, digits: [6] },
  ]);
});

test('Unit test #5: Hidden Pair', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // In row 0, digits 3 and 8 only appear in cells 1 and 5; other digits appear in >=3 cells
  cands[0] = maskOf(1, 2, 4, 5, 7);
  cands[1] = maskOf(1, 3, 8);
  cands[2] = maskOf(1, 2, 4, 5, 7);
  cands[3] = maskOf(2, 4, 5, 7);
  cands[5] = maskOf(3, 5, 7, 8);
  const step = techniques.findHiddenPair(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'Hidden Pair');
  assert.deepEqual(step.eliminations, [
    { cell: 1, digits: [1] },
    { cell: 5, digits: [5, 7] },
  ]);
});

test('Unit test #6: Naked Triple (with 2-candidate subsets)', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // Row 0: cells 0, 1, 2 form Naked Triple {1,2,3} where each only has 2 of the 3 digits
  cands[0] = maskOf(1, 2);
  cands[1] = maskOf(2, 3);
  cands[2] = maskOf(1, 3);
  cands[5] = maskOf(1, 4, 5);
  cands[8] = maskOf(2, 3, 9);
  const step = techniques.findNakedTriple(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'Naked Triple');
  assert.deepEqual(step.eliminations, [
    { cell: 5, digits: [1] },
    { cell: 8, digits: [2, 3] },
  ]);
});

test('Unit test #7: Hidden Triple', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // Row 0: digits 7, 8, 9 only appear in cells 0, 3, 6
  cands[0] = maskOf(1, 7, 8);
  cands[1] = maskOf(1, 2, 4);
  cands[2] = maskOf(2, 4, 5);
  cands[3] = maskOf(2, 8, 9);
  cands[6] = maskOf(5, 7, 9);
  const step = techniques.findHiddenTriple(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'Hidden Triple');
  assert.deepEqual(step.eliminations, [
    { cell: 0, digits: [1] },
    { cell: 3, digits: [2] },
    { cell: 6, digits: [5] },
  ]);
});

test('Unit test #8: X-Wing (row-based & col-based)', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // Digit 6 in rows 1 and 5 only at cols 2 and 7
  cands[1 * 9 + 2] = maskOf(6, 1);
  cands[1 * 9 + 7] = maskOf(6, 2);
  cands[5 * 9 + 2] = maskOf(6, 3);
  cands[5 * 9 + 7] = maskOf(6, 4);
  // Targets in cols 2 and 7 on other rows
  cands[3 * 9 + 2] = maskOf(6, 8);
  cands[8 * 9 + 7] = maskOf(6, 9);
  cands[3 * 9 + 4] = maskOf(6, 5); // untouched
  const step = techniques.findXWing(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'X-Wing');
  assert.deepEqual(step.eliminations, [
    { cell: 3 * 9 + 2, digits: [6] },
    { cell: 8 * 9 + 7, digits: [6] },
  ]);
});

test('Unit test #9: XY-Wing', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // Pivot (0,0)={1,2}, Wing1 (0,5)={1,3}, Wing2 (4,0)={2,3}
  // Cell (4,5) sees both Wing1 and Wing2 -> eliminate 3
  cands[0 * 9 + 0] = maskOf(1, 2);
  cands[0 * 9 + 5] = maskOf(1, 3);
  cands[4 * 9 + 0] = maskOf(2, 3);
  cands[4 * 9 + 5] = maskOf(3, 7, 8);
  cands[4 * 9 + 4] = maskOf(3, 9); // does NOT see Wing1 (0,5)
  const step = techniques.findXYWing(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'XY-Wing');
  assert.deepEqual(step.eliminations, [{ cell: 4 * 9 + 5, digits: [3] }]);
});

test('Unit test #10: Swordfish', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // Digit 4 in rows 0, 3, 6 confined to cols 1, 4, 8 (2 or 3 positions per row)
  cands[0 * 9 + 1] = maskOf(4, 2);
  cands[0 * 9 + 4] = maskOf(4, 3);
  cands[3 * 9 + 4] = maskOf(4, 5);
  cands[3 * 9 + 8] = maskOf(4, 6);
  cands[6 * 9 + 1] = maskOf(4, 7);
  cands[6 * 9 + 8] = maskOf(4, 9);
  // Targets on other rows in cols 1, 4, 8
  cands[2 * 9 + 1] = maskOf(4, 8);
  cands[5 * 9 + 4] = maskOf(4, 1);
  cands[8 * 9 + 8] = maskOf(4, 2);
  cands[2 * 9 + 2] = maskOf(4, 9); // untouched
  const step = techniques.findSwordfish(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'Swordfish');
  assert.deepEqual(step.eliminations, [
    { cell: 2 * 9 + 1, digits: [4] },
    { cell: 5 * 9 + 4, digits: [4] },
    { cell: 8 * 9 + 8, digits: [4] },
  ]);
});

test('Unit test #11: XYZ-Wing', () => {
  const grid = new Array(81).fill(0);
  const cands = emptyCandidates();
  // Pivot (0,0)={1,2,3}, Wing1 (0,2)={1,3} (same box 0 & row 0), Wing2 (4,0)={2,3} (same col 0)
  // Cells seeing ALL THREE: (1,0) and (2,0) (in box 0 and col 0!)
  // Cell (1,1) sees pivot & Wing1 but NOT Wing2 -> untouched
  cands[0 * 9 + 0] = maskOf(1, 2, 3);
  cands[0 * 9 + 2] = maskOf(1, 3);
  cands[4 * 9 + 0] = maskOf(2, 3);
  cands[1 * 9 + 0] = maskOf(3, 8);
  cands[2 * 9 + 0] = maskOf(3, 9);
  cands[1 * 9 + 1] = maskOf(3, 7); // does NOT see Wing2 (4,0)
  const step = techniques.findXYZWing(grid, cands);
  assert.ok(step);
  assert.equal(step.technique, 'XYZ-Wing');
  assert.deepEqual(
    step.eliminations.sort((a, b) => a.cell - b.cell),
    [
      { cell: 1 * 9 + 0, digits: [3] },
      { cell: 2 * 9 + 0, digits: [3] },
    ]
  );
});

test('Unit test #12: Simple Colouring (Rule a & Rule b)', () => {
  const grid = new Array(81).fill(0);

  // Rule (b) - Color Trap:
  // Digit 5 strong links:
  // Row 0: (0,0) -- (0,5)  [color 0 -- color 1]
  // Col 5: (0,5) -- (4,5)  [color 1 -- color 0]
  // Row 4: (4,5) -- (4,8)  [color 0 -- color 1]
  // Outside cell (0,8) sees (0,0)[color 0] and (4,8)[color 1] -> eliminate 5 from (0,8)
  // To ensure Row 0 has >2 candidates of 5? Wait: if (0,8) has 5, Row 0 would have 3 cells!
  // So build strong link in Box 0 / Col 0 instead:
  // Col 0: (0,0)[0] -- (6,0)[1] (only 2 in col 0)
  // Row 6: (6,0)[1] -- (6,5)[0] (only 2 in row 6)
  // Col 5: (6,5)[0] -- (3,5)[1] (only 2 in col 5)
  // Target outside component: (0,5) sees (0,0)[0] and (3,5)[1] (and (6,5)[0]).
  // Wait: if (0,5) has 5, Col 5 has 3 cells, so Col 5 wouldn't be strong!
  // Use (3,0) instead? No, Col 0. Use Box link!
  // Clean Color Trap:
  // Row 0: (0,0)[0] -- (0,3)[1] (only 2 in row 0)
  // Col 3: (0,3)[1] -- (4,3)[0] (only 2 in col 3)
  // Row 4: (4,3)[0] -- (4,7)[1] (only 2 in row 4)
  // Target: (0,7)? No, row 0. Target: (1,7) sees (4,7)[1] (col 7), and what color 0?
  // Put (0,0)[0] in box 0, (1,1) sees (0,0)[0]. Still needs col 7!
  // Better:
  // Row 1: (1,0)[0] -- (1,4)[1] (only 2 in row 1)
  // Col 4: (1,4)[1] -- (5,4)[0] (only 2 in col 4)
  // Row 5: (5,4)[0] -- (5,8)[1] (only 2 in row 5)
  // Cell (2,8)? No, box 0 is (0..2, 0..2), so (2,0) is in col 0 -> no.
  // Cell (0,8) is in row 0, col 8 (sees (5,8)[1]). We want it to also see a color-0 cell!
  // Add strong link in box 0: (1,0)[0] -- (0,1)[1]? Then (0,1) is color 1.
  // Instead:
  // Col 0: (1,0)[0] -- (7,0)[1]
  // Row 7: (7,0)[1] -- (7,5)[0]
  // Target (1,5) sees (1,0)[0] (row 1) and (7,5)[0]? Both color 0.
  // Make chain of 4 cells:
  // Col 0: (1,0)[0] -- (7,0)[1] (only 2 in col 0)
  // Row 7: (7,0)[1] -- (7,4)[0] (only 2 in row 7)
  // Col 4: (7,4)[0] -- (4,4)[1] (only 2 in col 4)
  // Target (1,4)? No, col 4.
  // Target (4,0)? No, col 0.
  // Target (0,4)? No, col 4.
  // Ah! Use box strong link for the last step so row & col are free!
  // Col 0: (0,0)[0] -- (6,0)[1] (only 2 in col 0)
  // Row 6: (6,0)[1] -- (6,4)[0] (only 2 in row 6)
  // Box 7: (6,4)[0] -- (7,5)[1] (only 2 in box 7)
  // Now target (0,5) is in row 0 (sees (0,0)[0]) AND col 5 (sees (7,5)[1])!
  // Check units of (0,5): Row 0 has (0,0) and (0,5) -> wait, row 0 would become strong link unless a 3rd cell in row 0 has 5!
  // Add a 3rd dummy cell (0,8) with 5 so row 0 has 3 cells (not a strong link), and col 5 has (0,5),(7,5),(3,5) (3 cells).
  const candsB = emptyCandidates();
  candsB[0 * 9 + 0] = maskOf(5, 1); // color 0
  candsB[6 * 9 + 0] = maskOf(5, 2); // color 1 (col 0 strong link)
  candsB[6 * 9 + 4] = maskOf(5, 3); // color 0 (row 6 strong link)
  candsB[7 * 9 + 5] = maskOf(5, 4); // color 1 (box 7 strong link)
  candsB[0 * 9 + 5] = maskOf(5, 8); // TARGET: sees (0,0)[0] & (7,5)[1]
  candsB[0 * 9 + 8] = maskOf(5, 9); // breaks row 0 strong link
  candsB[3 * 9 + 5] = maskOf(5, 7); // breaks col 5 strong link
  const stepB = techniques.findSimpleColouring(grid, candsB);
  assert.ok(stepB, 'Simple Colouring Rule (b) phải tìm ra');
  assert.equal(stepB.technique, 'Simple Colouring');
  assert.deepEqual(stepB.eliminations, [{ cell: 0 * 9 + 5, digits: [5] }]);

  // Rule (a) - Color Wrap: two cells of same color see each other
  // Col 0: (0,0)[0] -- (6,0)[1]
  // Row 6: (6,0)[1] -- (6,4)[0]
  // Box 7: (6,4)[0] -- (7,5)[1]
  // Col 5: (7,5)[1] -- (0,5)[0] -> (0,0)[0] and (0,5)[0] are BOTH color 0 and see each other in row 0!
  // Add (0,8) so row 0 isn't a strong link.
  const candsA = emptyCandidates();
  candsA[0 * 9 + 0] = maskOf(5, 1); // color 0
  candsA[6 * 9 + 0] = maskOf(5, 2); // color 1
  candsA[6 * 9 + 4] = maskOf(5, 3); // color 0
  candsA[7 * 9 + 5] = maskOf(5, 4); // color 1
  candsA[0 * 9 + 5] = maskOf(5, 8); // color 0 -> conflicts with (0,0) in row 0!
  candsA[0 * 9 + 8] = maskOf(5, 9); // breaks row 0 strong link
  const stepA = techniques.findSimpleColouring(grid, candsA);
  assert.ok(stepA, 'Simple Colouring Rule (a) phải tìm ra');
  assert.equal(stepA.technique, 'Simple Colouring');
  assert.deepEqual(
    stepA.eliminations.map((e) => e.cell).sort((a, b) => a - b),
    [0 * 9 + 0, 0 * 9 + 5, 6 * 9 + 4]
  );
});

// ============================================================================
// 4. getHint preserves previously eliminated candidates
// ============================================================================

test('getHint tính từ trạng thái hiện tại và giữ ứng viên đã loại trước đó', () => {
  const puzzle = parseGrid(SAMPLES[1].puzzle);
  const cands = computeCandidates(puzzle);
  const hint1 = getHint(puzzle, cands);
  assert.ok(hint1);
  assert.ok(hint1.areaLabel && hint1.explanation);

  // If we pass candidates after applying an elimination step, getHint advances instead of repeating
  const grid2 = new Array(81).fill(0);
  const c2 = emptyCandidates();
  c2[0] = maskOf(2, 6);
  c2[3] = maskOf(2, 6);
  c2[4] = maskOf(2, 5, 6);
  // Make sure no singles exist by giving other cells in row 0
  c2[1] = maskOf(1, 5);
  c2[2] = maskOf(1, 5);
  const firstStep = getHint(grid2, c2);
  assert.equal(firstStep.technique, 'Naked Pair');
  // Apply elimination to candidate mask
  c2[4] &= ~maskOf(2, 6);
  const secondStep = getHint(grid2, c2);
  assert.equal(secondStep.technique, 'Naked Single');
  assert.deepEqual(secondStep.placements, [{ cell: 4, digit: 5 }]);
});

// ============================================================================
// 5. Batch verification: 200 puzzles per level with fixed seed (800 total)
//    Checks: unique solution, valid, preserves givens, exact level,
//    solveLogically(L-1) fails for L > 1, 100% soundness on every step, 180° symmetry.
// ============================================================================

test('Kiểm tra hàng loạt: 200 đề mỗi mức (800 đề) với seed cố định', () => {
  const PER_LEVEL = 200;
  const stats = {};

  for (let level = 1; level <= 4; level++) {
    const rng = createRng(`drakengame-batch-level-${level}`);
    const t0 = Date.now();

    for (let idx = 0; idx < PER_LEVEL; idx++) {
      const generated = generatePuzzle(level, rng);
      const { puzzle, solution } = generated;

      // 1. 180° symmetry
      assert.equal(isSymmetric180(puzzle), true, `L${level}#${idx}: không đối xứng quay 180°`);

      // 2. Min clues floor check
      const clueCount = puzzle.filter((v) => v !== 0).length;
      const minClues = level === 1 ? 36 : 26;
      assert.ok(clueCount >= minClues, `L${level}#${idx}: số ô cho sẵn ${clueCount} < ${minClues}`);

      // 3. Unique solution & valid & preserves givens
      assert.equal(countSolutions(puzzle, 2), 1, `L${level}#${idx}: không có đúng 1 nghiệm`);
      assert.equal(isValidCompletedGrid(solution), true, `L${level}#${idx}: nghiệm không hợp lệ`);
      for (let i = 0; i < 81; i++) {
        if (puzzle[i] !== 0) {
          assert.equal(solution[i], puzzle[i], `L${level}#${idx}: nghiệm làm đổi ô cho sẵn ${i}`);
        }
      }

      // 4. gradePuzzle matches target level
      assert.equal(gradePuzzle(puzzle), level, `L${level}#${idx}: gradePuzzle sai mức`);

      // 5. For L > 1, solveLogically(grid, L - 1) MUST NOT solve it
      if (level > 1) {
        const lower = solveLogically(puzzle, level - 1);
        assert.equal(
          lower.solved,
          false,
          `L${level}#${idx}: không được giải xong chỉ bằng mức <= ${level - 1}`
        );
      }

      // 6. SOUNDNESS (most important): every single step must never place wrong digit
      //    or eliminate the true solution digit of any cell
      const res = solveLogically(puzzle, 4);
      assert.equal(res.solved, true, `L${level}#${idx}: solveLogically(4) phải giải được`);
      assert.equal(gridToString(res.grid), gridToString(solution), `L${level}#${idx}: nghiệm logic khác nghiệm chuẩn`);

      for (let sIdx = 0; sIdx < res.steps.length; sIdx++) {
        const step = res.steps[sIdx];
        if (step.action === 'place') {
          for (const p of step.placements) {
            assert.equal(
              p.digit,
              solution[p.cell],
              `L${level}#${idx} step ${sIdx} (${step.technique}): điền sai số ${p.digit} vào ô ${p.cell} (đúng là ${solution[p.cell]})`
            );
          }
        } else if (step.action === 'eliminate') {
          for (const e of step.eliminations) {
            assert.ok(
              !e.digits.includes(solution[e.cell]),
              `L${level}#${idx} step ${sIdx} (${step.technique}): loại mất chữ số đúng ${solution[e.cell]} của ô ${e.cell}`
            );
          }
        }
      }
    }

    stats[level] = Date.now() - t0;
  }

  console.log(
    `[BATCH 800] Hoàn tất 200 đề/mức: L1=${stats[1]}ms, L2=${stats[2]}ms, L3=${stats[3]}ms, L4=${stats[4]}ms`
  );
});

// ============================================================================
// 6. Distribution & speed benchmark (floor 26) vs reference numbers
// ============================================================================

test('Đối chiếu phân phối độ khó và tốc độ tham chiếu (sàn 26 ô)', () => {
  const TRIALS = 400;
  const rng = createRng('drakengame-distribution-bench');
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, null: 0 };
  const t0 = Date.now();

  for (let i = 0; i < TRIALS; i++) {
    const { puzzle } = digSymmetricPuzzle(26, rng);
    const res = solveLogically(puzzle, 4);
    if (!res.solved) counts.null++;
    else counts[res.maxLevelUsed]++;
  }

  const elapsedMs = Date.now() - t0;
  const pct = (n) => ((n / TRIALS) * 100).toFixed(1) + '%';
  console.log(
    `[BENCH ${TRIALS} trials, ${(elapsedMs / TRIALS).toFixed(2)} ms/trial] ` +
      `L1=${pct(counts[1])}, L2=${pct(counts[2])}, L3=${pct(counts[3])}, L4=${pct(counts[4])}, Unsolved=${pct(counts.null)}`
  );

  // Sanity check: all 4 levels and unsolved appear with reasonable distribution
  assert.ok(counts[1] > TRIALS * 0.45, 'Tỷ lệ mức 1 quá thấp bất thường');
  assert.ok(counts[2] > 0, 'Phải sinh ra được mức 2');
  assert.ok(counts[3] > 0, 'Phải sinh ra được mức 3');
  assert.ok(counts[4] > 0, 'Phải sinh ra được mức 4');
});
