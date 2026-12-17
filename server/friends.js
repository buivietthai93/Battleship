const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('./db');
const { JWT_SECRET } = require('./auth');
const { syncFacebookFriendsForUserId } = require('./oauth');

function createFriendsRouter({ getUserPresence, emitToUser }) {
  const router = express.Router();

  // Require valid logged-in account for all friend operations.
  router.use((req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '');
    if (!token) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản để dùng tính năng bạn bè.' });
    }
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      req.user = { id: payload.id, username: payload.username };
      next();
    } catch (e) {
      return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    }
  });

  // GET /api/friends — list friends (with online status), incoming & outgoing requests
  router.get('/', async (req, res) => {
    try {
      const overview = await db.getFriendsOverview(req.user.id);
      const friends = overview.friends.map((f) => {
        const presence = getUserPresence(f.id);
        return {
          ...f,
          presence,
          online: presence !== 'offline',
        };
      });

      // Online friends first, then alphabetical
      const rank = { online: 0, in_room: 1, in_game: 2, offline: 3 };
      friends.sort((a, b) => {
        const diff = (rank[a.presence] ?? 3) - (rank[b.presence] ?? 3);
        if (diff !== 0) return diff;
        return a.username.localeCompare(b.username);
      });

      res.json({
        friends,
        incoming: overview.incoming,
        outgoing: overview.outgoing,
      });
    } catch (err) {
      console.error('[FRIENDS] Lỗi lấy danh sách bạn bè:', err);
      res.status(500).json({ error: 'Không tải được danh sách bạn bè.' });
    }
  });

  // POST /api/friends/request — send friend request by username
  router.post('/request', async (req, res) => {
    try {
      const rawUsername = req.body && req.body.username;
      const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
      if (!username) {
        return res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập muốn kết bạn.' });
      }

      const target = await db.getUserByUsername(username);
      if (!target) {
        return res.status(404).json({ error: `Không tìm thấy người chơi "${username}".` });
      }

      const { friendship, autoAccepted } = await db.sendFriendRequest(req.user.id, target.id);

      emitToUser(req.user.id, 'friends_updated');
      emitToUser(target.id, 'friends_updated');

      if (autoAccepted) {
        emitToUser(target.id, 'friend_accepted', { username: req.user.username });
        return res.json({
          autoAccepted: true,
          friendshipId: friendship.id,
          message: `Bạn và ${target.username} đã trở thành bạn bè!`,
        });
      }

      emitToUser(target.id, 'friend_request_received', {
        friendshipId: friendship.id,
        fromId: req.user.id,
        fromUsername: req.user.username,
      });

      res.json({
        autoAccepted: false,
        friendshipId: friendship.id,
        message: `Đã gửi lời mời kết bạn tới ${target.username}.`,
      });
    } catch (err) {
      if (err && err.code === 'SELF_FRIEND') {
        return res.status(400).json({ error: 'Bạn không thể tự kết bạn với chính mình.' });
      }
      if (err && err.code === 'ALREADY_FRIENDS') {
        return res.status(409).json({ error: 'Hai bạn đã là bạn bè rồi.' });
      }
      if (err && err.code === 'REQUEST_EXISTS') {
        return res.status(409).json({ error: 'Bạn đã gửi lời mời kết bạn cho người này rồi.' });
      }
      console.error('[FRIENDS] Lỗi gửi lời mời kết bạn:', err);
      res.status(500).json({ error: 'Không thể gửi lời mời kết bạn.' });
    }
  });

  // POST /api/friends/respond — accept or decline incoming request
  router.post('/respond', async (req, res) => {
    try {
      const friendshipId = Number(req.body && req.body.friendshipId);
      const accept = Boolean(req.body && req.body.accept);

      if (!Number.isInteger(friendshipId) || friendshipId <= 0) {
        return res.status(400).json({ error: 'Lời mời không hợp lệ.' });
      }

      if (accept) {
        const updated = await db.acceptFriendshipById(friendshipId, req.user.id);
        if (!updated) {
          return res.status(404).json({ error: 'Lời mời kết bạn không còn tồn tại.' });
        }
        emitToUser(req.user.id, 'friends_updated');
        emitToUser(updated.requester_id, 'friends_updated');
        emitToUser(updated.requester_id, 'friend_accepted', { username: req.user.username });
        return res.json({ ok: true, message: 'Đã chấp nhận lời mời kết bạn.' });
      }

      const removed = await db.deleteFriendshipById(friendshipId, req.user.id);
      if (!removed) {
        return res.status(404).json({ error: 'Lời mời kết bạn không còn tồn tại.' });
      }
      emitToUser(req.user.id, 'friends_updated');
      const otherId = removed.requester_id === req.user.id ? removed.addressee_id : removed.requester_id;
      emitToUser(otherId, 'friends_updated');
      res.json({ ok: true, message: 'Đã từ chối lời mời kết bạn.' });
    } catch (err) {
      console.error('[FRIENDS] Lỗi phản hồi lời mời:', err);
      res.status(500).json({ error: 'Không thể xử lý lời mời kết bạn.' });
    }
  });

  // POST /api/friends/sync-facebook — refresh mutual Facebook friends playing this game
  router.post('/sync-facebook', async (req, res) => {
    try {
      const result = await syncFacebookFriendsForUserId(req.user.id, { emitToUser });
      if (!result.ok) {
        const status = result.code === 'FB_REAUTH_REQUIRED' ? 401 : 400;
        return res.status(status).json({ error: result.error, code: result.code });
      }

      let message;
      if (result.addedCount > 0) {
        message = `Đã tự động kết bạn với ${result.addedCount} bạn bè Facebook mới!`;
      } else if (result.matchedCount > 0) {
        message = `Đã đồng bộ: tất cả ${result.matchedCount} bạn bè Facebook đang chơi game đều đã ở trong danh sách bạn bè.`;
      } else {
        message = 'Chưa tìm thấy thêm bạn bè Facebook nào đang chơi game này.';
      }

      res.json({
        ok: true,
        matchedCount: result.matchedCount,
        addedCount: result.addedCount,
        message,
      });
    } catch (err) {
      console.error('[FRIENDS] Lỗi đồng bộ bạn bè Facebook:', err);
      res.status(500).json({ error: 'Không thể đồng bộ bạn bè Facebook lúc này.' });
    }
  });

  // DELETE /api/friends/:friendId — remove friend or cancel pending request
  router.delete('/:friendId', async (req, res) => {
    try {
      const friendId = Number(req.params.friendId);
      if (!Number.isInteger(friendId) || friendId <= 0) {
        return res.status(400).json({ error: 'ID người chơi không hợp lệ.' });
      }
      const removed = await db.removeFriendBetween(req.user.id, friendId);
      if (!removed) {
        return res.status(404).json({ error: 'Không tìm thấy mối quan hệ bạn bè.' });
      }
      emitToUser(req.user.id, 'friends_updated');
      emitToUser(friendId, 'friends_updated');
      res.json({ ok: true, message: 'Đã xóa khỏi danh sách bạn bè.' });
    } catch (err) {
      console.error('[FRIENDS] Lỗi xóa bạn bè:', err);
      res.status(500).json({ error: 'Không thể xóa bạn bè.' });
    }
  });

  return router;
}

module.exports = { createFriendsRouter };
