const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('./db');
const { JWT_SECRET } = require('./auth');
const { createSudokuRouter } = require('./sudoku');

function isValidTile(n) {
  if (n === 0) return true;
  if (!Number.isInteger(n) || n < 2 || n > 131072) return false;
  return (n & (n - 1)) === 0;
}

function createGamesRouter() {
  const router = express.Router();

  // GET /api/games/2048/leaderboard — public top players for 2048
  router.get('/2048/leaderboard', async (req, res) => {
    try {
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
      const leaderboard = await db.get2048Leaderboard(limit);
      res.json({ leaderboard });
    } catch (err) {
      console.error('[GAMES] Lỗi tải bảng xếp hạng 2048:', err);
      res.status(500).json({ error: 'Không tải được bảng xếp hạng 2048.' });
    }
  });

  // POST /api/games/2048/score — save personal best for logged-in account
  router.post('/2048/score', async (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '');
    if (!token) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập để lưu điểm kỷ lục.' });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    }

    const score = Math.floor(Number(req.body && req.body.score));
    const maxTile = Math.floor(Number(req.body && req.body.maxTile) || 0);

    if (!Number.isFinite(score) || score < 0 || score > 4000000) {
      return res.status(400).json({ error: 'Điểm số không hợp lệ.' });
    }
    if (!isValidTile(maxTile)) {
      return res.status(400).json({ error: 'Giá trị ô lớn nhất không hợp lệ.' });
    }

    try {
      const result = await db.update2048Best(payload.id, score, maxTile);
      if (!result) {
        return res.status(404).json({ error: 'Tài khoản không tồn tại.' });
      }
      res.json({
        ok: true,
        best2048: result.best2048,
        best2048Tile: result.best2048Tile,
        isNewBest: result.isNewBest,
      });
    } catch (err) {
      console.error('[GAMES] Lỗi lưu điểm 2048:', err);
      res.status(500).json({ error: 'Không thể lưu điểm kỷ lục 2048.' });
    }
  });

  // GET /api/games/ludo/leaderboard — public top players for Cờ Cá Ngựa
  router.get('/ludo/leaderboard', async (req, res) => {
    try {
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
      const leaderboard = await db.getLudoLeaderboard(limit);
      res.json({ leaderboard });
    } catch (err) {
      console.error('[GAMES] Lỗi tải bảng xếp hạng Cờ Cá Ngựa:', err);
      res.status(500).json({ error: 'Không tải được bảng xếp hạng Cờ Cá Ngựa.' });
    }
  });

  // Sudoku 9x9 API (sessions, hints, verification, leaderboards)
  router.use('/sudoku', createSudokuRouter());

  return router;
}

module.exports = { createGamesRouter };
