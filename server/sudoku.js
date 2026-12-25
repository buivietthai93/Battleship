'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('./db');
const { JWT_SECRET } = require('./auth');
const {
  ALL_MASK,
  ROW_OF,
  COL_OF,
  parseGrid,
  computeCandidates,
  getHint,
} = require('./sudokuEngine');

const BANK_PATH = path.join(__dirname, '..', 'data', 'sudoku-puzzles.json');
const MAX_MISTAKES = 3; // Tối đa 3 lượt sai — sai lượt thứ 4 là thua

let bankCache = null;

function loadPuzzleBank() {
  if (bankCache) return bankCache;
  const raw = fs.readFileSync(BANK_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  const byId = new Map();
  const byLevel = { 1: [], 2: [], 3: [], 4: [] };

  for (const entry of parsed.puzzles || []) {
    const puzzleArr = parseGrid(entry.puzzle);
    const solutionArr = parseGrid(entry.solution);
    if (!puzzleArr || !solutionArr) continue;
    const item = {
      id: entry.id,
      level: Number(entry.level),
      puzzleStr: entry.puzzle,
      puzzle: puzzleArr,
      solutionStr: entry.solution,
      solution: solutionArr,
      techniques: Array.isArray(entry.techniques) ? entry.techniques : [],
    };
    byId.set(item.id, item);
    if (byLevel[item.level]) byLevel[item.level].push(item);
  }

  bankCache = { byId, byLevel, total: byId.size };
  return bankCache;
}

function getOptionalAuthUser(req) {
  const header = req.headers.authorization || '';
  const token = header.replace(/^Bearer\s+/i, '').trim();
  if (!token) return { user: null, invalidToken: false };
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    return { user: { id: Number(payload.id), username: payload.username }, invalidToken: false };
  } catch {
    return { user: null, invalidToken: true };
  }
}

function makeSessionId() {
  return 'sdk_' + crypto.randomBytes(12).toString('hex');
}

function pickPuzzleForPlayer(bank, level, seenIdsSet, requestedPuzzleId = null) {
  if (requestedPuzzleId) {
    const exact = bank.byId.get(String(requestedPuzzleId).trim());
    if (exact && (!level || exact.level === level)) {
      return exact;
    }
    return null;
  }

  const pool = bank.byLevel[level] || [];
  if (!pool.length) return null;

  const unseen = pool.filter((p) => !seenIdsSet.has(p.id));
  const candidates = unseen.length > 0 ? unseen : pool;
  return candidates[crypto.randomInt(0, candidates.length)];
}

function verifyGivensIntact(originalPuzzle, submittedGrid) {
  for (let i = 0; i < 81; i++) {
    if (originalPuzzle[i] !== 0 && submittedGrid[i] !== originalPuzzle[i]) {
      return false;
    }
  }
  return true;
}

function cellShort(cell) {
  return `H${ROW_OF[cell] + 1}C${COL_OF[cell] + 1}`;
}

function createSudokuRouter() {
  const router = express.Router();

  // Eagerly load read-only puzzle bank into memory on startup
  const bank = loadPuzzleBank();

  // GET /api/games/sudoku/leaderboard?level=1..4&limit=10
  router.get('/leaderboard', async (req, res) => {
    const level = Number(req.query.level) || 1;
    if (!Number.isInteger(level) || level < 1 || level > 4) {
      return res.status(400).json({ error: 'Mức độ không hợp lệ (chỉ nhận 1 đến 4).' });
    }
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
    try {
      const leaderboard = await db.getSudokuLeaderboard(level, limit);
      res.json({ level, leaderboard });
    } catch (err) {
      console.error('[SUDOKU] Lỗi tải bảng xếp hạng:', err);
      res.status(500).json({ error: 'Không tải được bảng xếp hạng Sudoku.' });
    }
  });

  // GET /api/games/sudoku/stats — personal stats for logged-in player
  router.get('/stats', async (req, res) => {
    const { user } = getOptionalAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập để xem thống kê cá nhân.' });
    }
    try {
      const summary = await db.getUserSudokuSummary(user.id);
      res.json({ summary });
    } catch (err) {
      console.error('[SUDOKU] Lỗi tải thống kê cá nhân:', err);
      res.status(500).json({ error: 'Không tải được thống kê Sudoku.' });
    }
  });

  // POST /api/games/sudoku/start — create server-tracked session (no solution sent!)
  router.post('/start', async (req, res) => {
    const { user } = getOptionalAuthUser(req);
    const body = req.body || {};
    const requestedPuzzleId = typeof body.puzzleId === 'string' && body.puzzleId.trim()
      ? body.puzzleId.trim()
      : null;

    let level = Number(body.level);
    if (requestedPuzzleId) {
      const existing = bank.byId.get(requestedPuzzleId);
      if (!existing) {
        return res.status(404).json({ error: 'Không tìm thấy mã đề Sudoku yêu cầu.' });
      }
      level = existing.level;
    } else if (!Number.isInteger(level) || level < 1 || level > 4) {
      return res.status(400).json({ error: 'Mức độ không hợp lệ (1: Dễ, 2: Trung bình, 3: Khó, 4: Chuyên gia).' });
    }

    try {
      const seenIds = new Set();
      if (user) {
        const dbSeen = await db.getUserSeenSudokuPuzzleIds(user.id, level);
        for (const pid of dbSeen) seenIds.add(pid);
      }
      if (Array.isArray(body.seenPuzzleIds)) {
        for (const pid of body.seenPuzzleIds.slice(0, 300)) {
          if (typeof pid === 'string') seenIds.add(pid);
        }
      }

      const chosen = pickPuzzleForPlayer(bank, level, seenIds, requestedPuzzleId);
      if (!chosen) {
        return res.status(500).json({ error: 'Kho đề Sudoku hiện không có đề phù hợp.' });
      }

      const session = await db.createSudokuSession({
        id: makeSessionId(),
        userId: user ? user.id : null,
        puzzleId: chosen.id,
        level: chosen.level,
        startedAt: new Date().toISOString(),
      });

      res.json({
        sessionId: session.id,
        puzzleId: chosen.id,
        level: chosen.level,
        puzzle: chosen.puzzle.slice(),
        startedAt: session.startedAt,
        usedHint: false,
        mistakes: 0,
        maxMistakes: MAX_MISTAKES,
        failed: false,
        isGuest: !user,
      });
    } catch (err) {
      console.error('[SUDOKU] Lỗi tạo phiên chơi:', err);
      res.status(500).json({ error: 'Không thể khởi tạo ván Sudoku mới.' });
    }
  });

  // GET /api/games/sudoku/session/:sessionId — resume / sync metadata (no solution sent!)
  router.get('/session/:sessionId', async (req, res) => {
    const { user } = getOptionalAuthUser(req);
    try {
      const session = await db.getSudokuSession(req.params.sessionId);
      if (!session) {
        return res.status(404).json({ error: 'Phiên chơi Sudoku không tồn tại.' });
      }
      if (session.userId !== null && (!user || user.id !== session.userId)) {
        return res.status(403).json({ error: 'Bạn không có quyền truy cập phiên chơi này.' });
      }
      const puzzleEntry = bank.byId.get(session.puzzleId);
      if (!puzzleEntry) {
        return res.status(404).json({ error: 'Không tìm thấy đề của phiên chơi này.' });
      }

      res.json({
        sessionId: session.id,
        puzzleId: session.puzzleId,
        level: session.level,
        puzzle: puzzleEntry.puzzle.slice(),
        startedAt: session.startedAt,
        usedHint: session.usedHint,
        mistakes: session.mistakes || 0,
        maxMistakes: MAX_MISTAKES,
        failed: Boolean(session.failedAt) || (session.mistakes || 0) > MAX_MISTAKES,
        completed: Boolean(session.completedAt),
        elapsedMs: session.elapsedMs,
        serverNow: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[SUDOKU] Lỗi kiểm tra phiên:', err);
      res.status(500).json({ error: 'Không thể đồng bộ phiên chơi Sudoku.' });
    }
  });

  // POST /api/games/sudoku/move — server-checked single cell move (max 3 mistakes, 4th mistake = lose)
  router.post('/move', async (req, res) => {
    const { user } = getOptionalAuthUser(req);
    const body = req.body || {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const cell = Number(body.cell);
    const digit = Number(body.digit);

    if (!sessionId) {
      return res.status(400).json({ error: 'Thiếu mã phiên chơi (sessionId).' });
    }
    if (!Number.isInteger(cell) || cell < 0 || cell > 80) {
      return res.status(400).json({ error: 'Vị trí ô không hợp lệ.' });
    }
    if (!Number.isInteger(digit) || digit < 1 || digit > 9) {
      return res.status(400).json({ error: 'Chữ số không hợp lệ (1–9).' });
    }

    try {
      const session = await db.getSudokuSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: 'Phiên chơi Sudoku không tồn tại.' });
      }
      if (session.userId !== null && (!user || user.id !== session.userId)) {
        return res.status(403).json({ error: 'Phiên chơi không thuộc tài khoản hiện tại.' });
      }
      if (session.completedAt) {
        return res.status(409).json({ code: 'ALREADY_SUBMITTED', error: 'Ván chơi này đã hoàn thành.' });
      }
      if (session.failedAt || (session.mistakes || 0) > MAX_MISTAKES) {
        return res.status(409).json({
          code: 'SESSION_FAILED',
          error: 'Bạn đã sai quá 3 lượt nên ván chơi đã kết thúc.',
          mistakes: session.mistakes || MAX_MISTAKES + 1,
          maxMistakes: MAX_MISTAKES,
          failed: true,
        });
      }

      const puzzleEntry = bank.byId.get(session.puzzleId);
      if (!puzzleEntry) {
        return res.status(404).json({ error: 'Không tìm thấy dữ liệu đề gốc.' });
      }
      if (puzzleEntry.puzzle[cell] !== 0) {
        return res.status(400).json({ code: 'GIVENS_MODIFIED', error: 'Không thể sửa ô cho sẵn.' });
      }

      const isCorrect = puzzleEntry.solution[cell] === digit;
      if (isCorrect) {
        return res.json({
          ok: true,
          correct: true,
          cell,
          digit,
          mistakes: session.mistakes || 0,
          maxMistakes: MAX_MISTAKES,
          failed: false,
        });
      }

      const startedMs = new Date(session.startedAt).getTime();
      const elapsedMs = Math.max(1000, Date.now() - (Number.isFinite(startedMs) ? startedMs : Date.now()));
      const updated = await db.recordSudokuSessionMistake(session.id, {
        maxMistakes: MAX_MISTAKES,
        elapsedMs,
      });

      const mistakes = updated ? updated.mistakes : (session.mistakes || 0) + 1;
      const failed = Boolean(updated && updated.failedAt) || mistakes > MAX_MISTAKES;

      return res.json({
        ok: true,
        correct: false,
        cell,
        digit,
        mistakes,
        maxMistakes: MAX_MISTAKES,
        failed,
        elapsedMs: failed ? elapsedMs : null,
      });
    } catch (err) {
      console.error('[SUDOKU] Lỗi kiểm tra nước đi:', err);
      res.status(500).json({ error: 'Không thể kiểm tra nước đi lúc này.' });
    }
  });

  // POST /api/games/sudoku/hint — server-computed logical hint, marks session used_hint = true
  router.post('/hint', async (req, res) => {
    const { user } = getOptionalAuthUser(req);
    const body = req.body || {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const grid = parseGrid(body.grid);

    if (!sessionId) {
      return res.status(400).json({ error: 'Thiếu mã phiên chơi (sessionId).' });
    }
    if (!grid) {
      return res.status(400).json({ error: 'Trạng thái bàn cờ không hợp lệ (cần mảng 81 số 0–9).' });
    }

    try {
      const session = await db.getSudokuSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: 'Phiên chơi Sudoku không tồn tại.' });
      }
      if (session.userId !== null && (!user || user.id !== session.userId)) {
        return res.status(403).json({ error: 'Phiên chơi không thuộc tài khoản hiện tại.' });
      }
      if (session.completedAt) {
        return res.status(409).json({ error: 'Ván chơi này đã kết thúc.' });
      }
      if (session.failedAt || (session.mistakes || 0) > MAX_MISTAKES) {
        return res.status(409).json({
          code: 'SESSION_FAILED',
          error: 'Ván chơi đã kết thúc vì sai quá 3 lượt.',
        });
      }

      const puzzleEntry = bank.byId.get(session.puzzleId);
      if (!puzzleEntry) {
        return res.status(404).json({ error: 'Không tìm thấy dữ liệu đề gốc.' });
      }

      if (!verifyGivensIntact(puzzleEntry.puzzle, grid)) {
        return res.status(400).json({
          code: 'GIVENS_MODIFIED',
          error: 'Các ô cho sẵn của đề không được phép thay đổi.',
        });
      }

      // Check if player has entered any wrong digits BEFORE logical deduction
      const wrongCells = [];
      for (let i = 0; i < 81; i++) {
        if (grid[i] !== 0 && puzzleEntry.puzzle[i] === 0 && grid[i] !== puzzleEntry.solution[i]) {
          wrongCells.push(i);
        }
      }

      if (wrongCells.length > 0) {
        await db.markSudokuSessionHint(session.id, null);
        return res.json({
          ok: true,
          usedHint: true,
          hasWrongCells: true,
          wrongCount: wrongCells.length,
          wrongCells,
          tier1: {
            technique: 'Phát hiện ô điền sai',
            areaLabel: `Hiện có ${wrongCells.length} ô bạn đã điền chưa đúng`,
          },
          tier2: {
            explanation: `Bạn đang điền sai ${wrongCells.length} ô (${wrongCells.map(cellShort).join(', ')}). Hãy xóa hoặc sửa các ô được đánh dấu trước khi suy luận tiếp.`,
            focusCells: wrongCells,
            relatedCells: [],
          },
          tier3: {
            action: 'clear_wrong',
            clearCells: wrongCells,
          },
        });
      }

      // Check if board is already completely & correctly solved
      if (grid.every((v) => v !== 0)) {
        return res.json({
          ok: true,
          usedHint: session.usedHint,
          alreadySolved: true,
          message: 'Bàn cờ đã điền đầy đủ và chính xác!',
        });
      }

      // Compute fresh candidates from current numbers, preserving previously eliminated candidates from earlier hints
      const baseCands = computeCandidates(grid);
      if (!baseCands) {
        return res.status(400).json({ error: 'Bàn cờ đang có xung đột luật.' });
      }

      const storedElims = session.hintEliminations || {};
      const effectiveCands = new Uint16Array(81);
      for (let i = 0; i < 81; i++) {
        if (grid[i] !== 0) {
          effectiveCands[i] = 0;
          continue;
        }
        const elimMask = Number(storedElims[String(i)]) || 0;
        const solBit = 1 << (puzzleEntry.solution[i] - 1);
        // Never allow true solution bit to be masked out
        const safeElim = elimMask & ~solBit & ALL_MASK;
        const masked = baseCands[i] & ~safeElim;
        effectiveCands[i] = masked !== 0 ? masked : baseCands[i];
      }

      const step = getHint(grid, effectiveCands);
      if (!step) {
        await db.markSudokuSessionHint(session.id, null);
        return res.status(422).json({
          error: 'Không tìm thấy bước suy luận logic tiếp theo từ trạng thái hiện tại.',
        });
      }

      // Persist newly eliminated candidates in session so subsequent hints advance properly
      const nextElims = { ...storedElims };
      if (step.action === 'eliminate') {
        for (const e of step.eliminations) {
          let addMask = 0;
          for (const d of e.digits) addMask |= 1 << (d - 1);
          const key = String(e.cell);
          nextElims[key] = ((Number(nextElims[key]) || 0) | addMask) & ALL_MASK;
        }
      }

      await db.markSudokuSessionHint(session.id, nextElims);

      res.json({
        ok: true,
        usedHint: true,
        hasWrongCells: false,
        step: {
          technique: step.technique,
          techniqueVi: step.techniqueVi,
          level: step.level,
          action: step.action,
          placements: step.placements,
          eliminations: step.eliminations,
          focusCells: step.focusCells,
          relatedCells: step.relatedCells,
          colorGroups: step.colorGroups || null,
          areaLabel: step.areaLabel,
          explanation: step.explanation,
        },
      });
    } catch (err) {
      console.error('[SUDOKU] Lỗi xử lý gợi ý:', err);
      res.status(500).json({ error: 'Không thể tạo gợi ý lúc này.' });
    }
  });

  // POST /api/games/sudoku/submit — verify grid against server solution & record result once
  router.post('/submit', async (req, res) => {
    const { user } = getOptionalAuthUser(req);
    const body = req.body || {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const grid = parseGrid(body.grid);

    if (!sessionId) {
      return res.status(400).json({ error: 'Thiếu mã phiên chơi (sessionId).' });
    }
    if (!grid) {
      return res.status(400).json({ error: 'Dữ liệu lưới bài làm không hợp lệ.' });
    }

    try {
      const session = await db.getSudokuSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: 'Phiên chơi Sudoku không tồn tại.' });
      }
      if (session.userId !== null && (!user || user.id !== session.userId)) {
        return res.status(403).json({ error: 'Phiên chơi không thuộc tài khoản hiện tại.' });
      }
      if (session.failedAt || (session.mistakes || 0) > MAX_MISTAKES) {
        return res.status(409).json({
          code: 'SESSION_FAILED',
          error: 'Ván chơi đã thua vì sai quá 3 lượt — không thể nộp bài.',
        });
      }
      if (session.completedAt) {
        return res.status(409).json({
          code: 'ALREADY_SUBMITTED',
          error: 'Phiên chơi này đã được ghi nhận kết quả trước đó.',
        });
      }

      const puzzleEntry = bank.byId.get(session.puzzleId);
      if (!puzzleEntry) {
        return res.status(404).json({ error: 'Không tìm thấy đề gốc của phiên chơi.' });
      }

      // 1. Ensure givens were not altered
      if (!verifyGivensIntact(puzzleEntry.puzzle, grid)) {
        return res.status(400).json({
          code: 'GIVENS_MODIFIED',
          error: 'Ô cho sẵn đã bị thay đổi — bài làm bị từ chối.',
        });
      }

      // 2. Ensure grid is completely filled
      if (grid.some((v) => v < 1 || v > 9)) {
        return res.status(400).json({
          code: 'INCOMPLETE_GRID',
          error: 'Lưới chưa được điền đầy đủ 81 ô.',
        });
      }

      // 3. Compare strictly with server solution (do NOT complete session if wrong!)
      let mismatchCount = 0;
      for (let i = 0; i < 81; i++) {
        if (grid[i] !== puzzleEntry.solution[i]) mismatchCount++;
      }
      if (mismatchCount > 0) {
        return res.status(400).json({
          code: 'INCORRECT_SOLUTION',
          error: 'Lưới đã đầy nhưng vẫn còn ô chưa chính xác. Hãy kiểm tra lại nhé!',
          mismatchCount,
        });
      }

      // 4. Authoritative server time (includes any pause duration)
      const startedMs = new Date(session.startedAt).getTime();
      const nowMs = Date.now();
      const elapsedMs = Math.max(1000, nowMs - (Number.isFinite(startedMs) ? startedMs : nowMs));

      const outcome = await db.completeSudokuSession({
        sessionId: session.id,
        elapsedMs,
        completedAt: new Date(nowMs).toISOString(),
      });

      if (outcome.failed) {
        return res.status(409).json({
          code: 'SESSION_FAILED',
          error: 'Ván chơi đã thua vì sai quá 3 lượt — không thể nộp bài.',
        });
      }
      if (outcome.alreadyCompleted) {
        return res.status(409).json({
          code: 'ALREADY_SUBMITTED',
          error: 'Phiên chơi này đã được ghi nhận kết quả trước đó.',
        });
      }

      const summary = session.userId ? await db.getUserSudokuSummary(session.userId) : null;

      res.json({
        ok: true,
        sessionId: session.id,
        puzzleId: session.puzzleId,
        level: session.level,
        elapsedMs,
        usedHint: session.usedHint,
        ranked: Boolean(session.userId && !session.usedHint),
        isGuest: !session.userId,
        isNewBest: Boolean(outcome.isNewBest),
        bestTimeMs: outcome.bestTimeMs,
        summary,
      });
    } catch (err) {
      console.error('[SUDOKU] Lỗi nộp bài:', err);
      res.status(500).json({ error: 'Không thể xác nhận kết quả Sudoku lúc này.' });
    }
  });

  return router;
}

module.exports = { createSudokuRouter, loadPuzzleBank };
