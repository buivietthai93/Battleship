const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  console.warn('[AUTH] Cảnh báo: chưa đặt biến môi trường JWT_SECRET trong production!');
}

const router = express.Router();

const USERNAME_RE = /^[a-zA-Z0-9_]{3,16}$/;

router.post('/register', async (req, res) => {
  try {
    const rawUsername = req.body && req.body.username;
    const password = req.body && req.body.password;
    const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';

    if (!username || !USERNAME_RE.test(username)) {
      return res.status(400).json({
        error: 'Tên đăng nhập phải dài 3-16 ký tự, chỉ gồm chữ, số và dấu gạch dưới.',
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

    res.json({ token, username: user.username, wins: user.wins || 0, losses: user.losses || 0 });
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
    const ok = user && typeof password === 'string' && (await bcrypt.compare(password, user.password_hash));

    if (!ok) {
      return res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu.' });
    }

    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, {
      expiresIn: '30d',
    });

    res.json({ token, username: user.username, wins: user.wins, losses: user.losses });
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
    res.json({ username: user.username, wins: user.wins, losses: user.losses });
  } catch (err) {
    console.error('[AUTH] Lỗi lấy thông tin tài khoản:', err);
    res.status(500).json({ error: 'Lỗi máy chủ khi kiểm tra tài khoản.' });
  }
});

module.exports = { router, JWT_SECRET };
