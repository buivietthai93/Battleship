'use strict';

const fs = require('fs');
const path = require('path');
const {
  createRng,
  generatePuzzle,
  gridToString,
  countSolutions,
  gradePuzzle,
  solveLogically,
  isSymmetric180,
} = require('../server/sudokuEngine');

const COUNT_PER_LEVEL = Math.max(200, Number(process.argv[2]) || 250);
const OUTPUT_PATH = path.join(__dirname, '..', 'data', 'sudoku-puzzles.json');

function main() {
  const startedAt = Date.now();
  const seenPuzzles = new Set();
  const puzzles = [];
  const summary = {};

  for (let level = 1; level <= 4; level++) {
    const rng = createRng(`drakengame-sudoku-bank-v1-level-${level}`);
    const t0 = Date.now();
    let generatedCount = 0;
    let totalAttempts = 0;
    let duplicatesSkipped = 0;
    let minCluesSeen = 81;
    let maxCluesSeen = 0;

    while (generatedCount < COUNT_PER_LEVEL) {
      const item = generatePuzzle(level, rng);
      totalAttempts += item.attempts;
      const puzzleStr = gridToString(item.puzzle);
      const solutionStr = gridToString(item.solution);

      if (seenPuzzles.has(puzzleStr)) {
        duplicatesSkipped++;
        continue;
      }

      // Independent sanity verification before writing to bank
      if (countSolutions(item.puzzle, 2) !== 1) {
        throw new Error(`Bank integrity failed (non-unique) at L${level}`);
      }
      if (!isSymmetric180(item.puzzle)) {
        throw new Error(`Bank integrity failed (not 180° symmetric) at L${level}`);
      }
      if (gradePuzzle(item.puzzle) !== level) {
        throw new Error(`Bank integrity failed (grade mismatch) at L${level}`);
      }
      if (level > 1 && solveLogically(item.puzzle, level - 1).solved) {
        throw new Error(`Bank integrity failed (solved by lower level) at L${level}`);
      }

      seenPuzzles.add(puzzleStr);
      generatedCount++;

      if (item.clues < minCluesSeen) minCluesSeen = item.clues;
      if (item.clues > maxCluesSeen) maxCluesSeen = item.clues;

      puzzles.push({
        id: `sdk_L${level}_${String(generatedCount).padStart(4, '0')}`,
        level,
        puzzle: puzzleStr,
        solution: solutionStr,
        techniques: item.techniques,
      });
    }

    const elapsedMs = Date.now() - t0;
    summary[level] = {
      count: generatedCount,
      attempts: totalAttempts,
      duplicatesSkipped,
      cluesRange: [minCluesSeen, maxCluesSeen],
      elapsedMs,
    };
    console.log(
      `[BANK] Mức ${level}: ${generatedCount} đề (${totalAttempts} lần thử, trùng bỏ qua: ${duplicatesSkipped}, ô cho sẵn: ${minCluesSeen}-${maxCluesSeen}) trong ${elapsedMs}ms`
    );
  }

  const outDir = path.dirname(OUTPUT_PATH);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    countsByLevel: {
      1: summary[1].count,
      2: summary[2].count,
      3: summary[3].count,
      4: summary[4].count,
    },
    puzzles,
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(payload), 'utf8');
  const sizeKb = (fs.statSync(OUTPUT_PATH).size / 1024).toFixed(1);
  console.log(
    `[BANK] Đã ghi ${puzzles.length} đề vào ${OUTPUT_PATH} (${sizeKb} KB) trong ${Date.now() - startedAt}ms`
  );
}

main();
