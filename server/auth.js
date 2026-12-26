const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  console.warn('[AUTH] Cảnh báo: chưa đặt biến môi trường JWT_SECRET trong production!');
}

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;
const PRESET_AVATAR_RE = /^preset:[a-z0-9_-]{1,24}$/;
const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR_LENGTH = 200000; // ~150KB binary after client-side resize

function validateAvatar(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Định dạng ảnh đại diện không hợp lệ.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (PRESET_AVATAR_RE.test(trimmed)) {
    return { ok: true, value: trimmed };
  }
  if (trimmed.length > MAX_AVATAR_LENGTH) {
    return { ok: false, error: 'Ảnh đại diện quá lớn. Vui lòng chọn ảnh nhỏ hơn.' };
  }
  if (DATA_IMAGE_RE.test(trimmed)) {
    return { ok: true, value: trimmed };
  }
  return { ok: false, error: 'Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WebP.' };
}

function createAuthRouter({ onAvatarUpdated, onUsernameUpdated } = {}) {
  const router = express.Router();

  router.post('/register', async (req, res) => {
    try {
      const rawUsername = req.body && req.body.username;
      const password = req.body && req.body.password;
      const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';

      if (!username || !USERNAME_RE.test(username)) {
        return res.status(400).json({
          error: 'Tên đăng nhập phải dài 3-32 ký tự, chỉ gồm chữ, số và dấu gạch dưới.',
        });
      }
      if (typeof password !== 'string' || password.length < 4) {
        return res.status(400).json({ error: 'Mật khẩu phải có ít nhất 4 ký tự.' });
      }

      const existing = await db.getUserByUsername(username);
      if (existing) {
        return res.status(409).json({ error: 'Tên đăng nhập đã được sử dụng.' });
      }

      const hash = await bcrypt.hash(password, 10);
      const user = await db.createUser(username, hash);

      const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, {
        expiresIn: '30d',
      });
      const sudokuSummary = await db.getUserSudokuSummary(user.id);

      res.json({
        token,
        username: user.username,
        avatar: user.avatar || null,
        hasGoogle: Boolean(user.google_id),
        wins: user.wins || 0,
        losses: user.losses || 0,
        best2048: user.best_2048 || 0,
        best2048Tile: user.best_2048_tile || 0,
        caroWins: user.caro_wins || 0,
        caroLosses: user.caro_losses || 0,
        chessWins: user.chess_wins || 0,
        chessLosses: user.chess_losses || 0,
        chessDraws: user.chess_draws || 0,
        xiangqiWins: user.xiangqi_wins || 0,
        xiangqiLosses: user.xiangqi_losses || 0,
        xiangqiDraws: user.xiangqi_draws || 0,
        ludoWins: user.ludo_wins || 0,
        ludoLosses: user.ludo_losses || 0,
        sudokuSummary,
      });
    } catch (err) {
      if (err && (err.code === 'USER_EXISTS' || err.code === '23505')) {
        return res.status(409).json({ error: 'Tên đăng nhập đã được sử dụng.' });
      }
      console.error('[AUTH] Lỗi đăng ký:', err);
      res.status(500).json({ error: 'Lỗi máy chủ khi tạo tài khoản. Vui lòng thử lại.' });
    }
  });

  router.post('/login', async (req, res) => {
    try {
      const rawUsername = req.body && req.body.username;
      const password = req.body && req.body.password;
      const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';

      const user = username ? await db.getUserByUsername(username) : null;
      if (user && !user.password_hash) {
        return res.status(401).json({
          error: 'Tài khoản này dùng đăng nhập Google. Vui lòng chọn nút Google bên dưới.',
        });
      }
      const ok =
        user &&
        user.password_hash &&
        typeof password === 'string' &&
        (await bcrypt.compare(password, user.password_hash));

      if (!ok) {
        return res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu.' });
      }

      const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, {
        expiresIn: '30d',
      });
      const sudokuSummary = await db.getUserSudokuSummary(user.id);

      res.json({
        token,
        username: user.username,
        avatar: user.avatar || null,
        hasGoogle: Boolean(user.google_id),
        wins: user.wins,
        losses: user.losses,
        best2048: user.best_2048 || 0,
        best2048Tile: user.best_2048_tile || 0,
        caroWins: user.caro_wins || 0,
        caroLosses: user.caro_losses || 0,
        chessWins: user.chess_wins || 0,
        chessLosses: user.chess_losses || 0,
        chessDraws: user.chess_draws || 0,
        xiangqiWins: user.xiangqi_wins || 0,
        xiangqiLosses: user.xiangqi_losses || 0,
        xiangqiDraws: user.xiangqi_draws || 0,
        ludoWins: user.ludo_wins || 0,
        ludoLosses: user.ludo_losses || 0,
        sudokuSummary,
      });
    } catch (err) {
      console.error('[AUTH] Lỗi đăng nhập:', err);
      res.status(500).json({ error: 'Lỗi máy chủ khi đăng nhập. Vui lòng thử lại.' });
    }
  });

  router.get('/me', async (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Thiếu token đăng nhập.' });

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (e) {
      return res.status(401).json({ error: 'Token không hợp lệ hoặc đã hết hạn.' });
    }

    try {
      const user = await db.getUserById(payload.id);
      if (!user) return res.status(401).json({ error: 'Tài khoản không tồn tại.' });
      const sudokuSummary = await db.getUserSudokuSummary(user.id);
      res.json({
        username: user.username,
        avatar: user.avatar || null,
        hasGoogle: Boolean(user.google_id),
        wins: user.wins,
        losses: user.losses,
        best2048: user.best_2048 || 0,
        best2048Tile: user.best_2048_tile || 0,
        caroWins: user.caro_wins || 0,
        caroLosses: user.caro_losses || 0,
        chessWins: user.chess_wins || 0,
        chessLosses: user.chess_losses || 0,
        chessDraws: user.chess_draws || 0,
        xiangqiWins: user.xiangqi_wins || 0,
        xiangqiLosses: user.xiangqi_losses || 0,
        xiangqiDraws: user.xiangqi_draws || 0,
        ludoWins: user.ludo_wins || 0,
        ludoLosses: user.ludo_losses || 0,
        sudokuSummary,
      });
    } catch (err) {
      console.error('[AUTH] Lỗi lấy thông tin tài khoản:', err);
      res.status(500).json({ error: 'Lỗi máy chủ khi kiểm tra tài khoản.' });
    }
  });

  router.put('/me/avatar', async (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản để đổi ảnh đại diện.' });

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (e) {
      return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    }

    const check = validateAvatar(req.body ? req.body.avatar : null);
    if (!check.ok) {
      return res.status(400).json({ error: check.error });
    }

    try {
      const updated = await db.updateUserAvatar(payload.id, check.value);
      if (!updated) return res.status(404).json({ error: 'Tài khoản không tồn tại.' });

      if (typeof onAvatarUpdated === 'function') {
        Promise.resolve(onAvatarUpdated(updated.id, updated.avatar || null)).catch((err) => {
          console.error('[AUTH] Lỗi đồng bộ ảnh đại diện:', err);
        });
      }

      res.json({
        ok: true,
        avatar: updated.avatar || null,
      });
    } catch (err) {
      console.error('[AUTH] Lỗi cập nhật ảnh đại diện:', err);
      res.status(500).json({ error: 'Lỗi máy chủ khi lưu ảnh đại diện. Vui lòng thử lại.' });
    }
  });

  router.put('/me/username', async (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản để đổi tên.' });

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET);
    } catch (e) {
      return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    }

    const rawUsername = req.body && req.body.username;
    const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
    if (!username || !USERNAME_RE.test(username)) {
      return res.status(400).json({
        error: 'Tên đăng nhập phải dài 3-32 ký tự, chỉ gồm chữ, số và dấu gạch dưới.',
      });
    }

    try {
      const updated = await db.updateUsername(payload.id, username);
      if (!updated) return res.status(404).json({ error: 'Tài khoản không tồn tại.' });

      const newToken = jwt.sign({ id: updated.id, username: updated.username }, JWT_SECRET, {
        expiresIn: '30d',
      });

      if (typeof onUsernameUpdated === 'function') {
        Promise.resolve(onUsernameUpdated(updated.id, updated.username)).catch((err) => {
          console.error('[AUTH] Lỗi đồng bộ tên người dùng:', err);
        });
      }

      res.json({
        ok: true,
        username: updated.username,
        token: newToken,
      });
    } catch (err) {
      if (err && (err.code === 'USER_EXISTS' || err.code === '23505')) {
        return res.status(409).json({ error: 'Tên đăng nhập này đã được người khác sử dụng.' });
      }
      console.error('[AUTH] Lỗi đổi tên đăng nhập:', err);
      res.status(500).json({ error: 'Lỗi máy chủ khi lưu tên mới. Vui lòng thử lại.' });
    }
  });

  return router;
}

module.exports = { createAuthRouter, router: createAuthRouter(), JWT_SECRET };
