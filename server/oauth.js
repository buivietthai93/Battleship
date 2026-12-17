const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('./db');
const { JWT_SECRET } = require('./auth');

const STATE_COOKIE_NAME = 'bs_oauth_state';
const ALLOWED_AVATAR_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_AVATAR_BYTES = 145000;

function getOAuthConfig() {
  return {
    googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    facebookAppId: (process.env.FACEBOOK_APP_ID || '').trim(),
    facebookAppSecret: (process.env.FACEBOOK_APP_SECRET || '').trim(),
    facebookGraphVersion: (process.env.FACEBOOK_GRAPH_VERSION || 'v19.0').trim(),
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
  };
}

function getProvidersStatus() {
  const cfg = getOAuthConfig();
  return {
    google: Boolean(cfg.googleClientId && cfg.googleClientSecret),
    facebook: Boolean(cfg.facebookAppId && cfg.facebookAppSecret),
  };
}

function getBaseUrl(req) {
  const cfg = getOAuthConfig();
  if (cfg.publicBaseUrl) return cfg.publicBaseUrl;
  const fwdProto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = fwdProto || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}`;
}

function isSecureRequest(req) {
  const fwdProto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return fwdProto === 'https' || req.secure;
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function setStateCookie(res, nonce, req) {
  const parts = [
    `${STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}`,
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=600',
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearStateCookie(res, req) {
  const parts = [
    `${STATE_COOKIE_NAME}=`,
    'Path=/api/auth',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function redirectWithHash(res, params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  }
  res.redirect(`/#${qs.toString()}`);
}

function extractLinkUserId(req) {
  const token = typeof req.query.linkToken === 'string' ? req.query.linkToken.trim() : '';
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const uid = Number(payload && payload.id);
    return Number.isInteger(uid) && uid > 0 ? uid : null;
  } catch {
    return null;
  }
}

function signOAuthState({ provider, nonce, linkUserId }) {
  return jwt.sign(
    { provider, nonce, linkUserId: linkUserId || null, purpose: 'oauth_state' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
}

function verifyOAuthState(req, expectedProvider) {
  const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
  if (!stateParam) return null;

  let payload;
  try {
    payload = jwt.verify(stateParam, JWT_SECRET);
  } catch {
    return null;
  }

  if (!payload || payload.purpose !== 'oauth_state' || payload.provider !== expectedProvider) {
    return null;
  }

  const cookies = parseCookies(req);
  if (!cookies[STATE_COOKIE_NAME] || cookies[STATE_COOKIE_NAME] !== payload.nonce) {
    return null;
  }

  return payload;
}

async function fetchAvatarAsDataUrl(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string' || !/^https:\/\//i.test(imageUrl)) {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(imageUrl, { signal: controller.signal, redirect: 'follow' });
    if (!res.ok) return null;

    const rawMime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    if (!ALLOWED_AVATAR_MIMES.has(mime)) return null;

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_AVATAR_BYTES) return null;

    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFacebookFriendIds(accessToken) {
  const cfg = getOAuthConfig();
  const ids = [];
  let nextUrl =
    `https://graph.facebook.com/${cfg.facebookGraphVersion}/me/friends` +
    `?fields=id&limit=100&access_token=${encodeURIComponent(accessToken)}`;

  for (let page = 0; page < 10 && nextUrl; page++) {
    const res = await fetch(nextUrl);
    const data = await res.json();
    if (!res.ok || data.error) {
      const code = data && data.error ? data.error.code : null;
      const err = new Error((data && data.error && data.error.message) || 'Facebook Graph API error');
      if (code === 190 || code === 102) {
        err.code = 'FB_TOKEN_INVALID';
      }
      throw err;
    }

    if (Array.isArray(data.data)) {
      for (const item of data.data) {
        if (item && item.id) ids.push(String(item.id));
      }
    }
    nextUrl = data.paging && data.paging.next ? data.paging.next : null;
  }

  return ids;
}

async function syncFacebookFriendsForUserId(userId, { emitToUser, accessTokenOverride } = {}) {
  const user = await db.getUserById(userId);
  if (!user) {
    return { ok: false, code: 'USER_NOT_FOUND', error: 'Tài khoản không tồn tại.' };
  }

  const token = accessTokenOverride || user.facebook_access_token;
  if (!user.facebook_id || !token) {
    return {
      ok: false,
      code: 'FB_NOT_LINKED',
      error: 'Tài khoản chưa liên kết Facebook hoặc cần đăng nhập lại bằng Facebook.',
    };
  }

  let fbFriendIds;
  try {
    fbFriendIds = await fetchFacebookFriendIds(token);
  } catch (err) {
    if (err && err.code === 'FB_TOKEN_INVALID') {
      return {
        ok: false,
        code: 'FB_REAUTH_REQUIRED',
        error: 'Phiên kết nối Facebook đã hết hạn. Vui lòng đăng nhập lại bằng Facebook.',
      };
    }
    throw err;
  }

  const { matchedCount, addedFriendIds } = await db.syncFacebookFriendsForUser(user.id, fbFriendIds);

  if (typeof emitToUser === 'function' && addedFriendIds.length > 0) {
    emitToUser(user.id, 'friends_updated');
    for (const fid of addedFriendIds) {
      emitToUser(fid, 'friends_updated');
      emitToUser(fid, 'friend_accepted', { username: user.username });
    }
  }

  return {
    ok: true,
    matchedCount,
    addedCount: addedFriendIds.length,
  };
}

function createOAuthRouter({ emitToUser } = {}) {
  const router = express.Router();

  // GET /api/auth/providers — tells frontend which OAuth providers are configured
  router.get('/providers', (req, res) => {
    res.json(getProvidersStatus());
  });

  // ---- Google OAuth 2.0 ----
  router.get('/google', (req, res) => {
    const cfg = getOAuthConfig();
    if (!cfg.googleClientId || !cfg.googleClientSecret) {
      return redirectWithHash(res, {
        oauth_error:
          'Đăng nhập Google chưa được cấu hình trên máy chủ (thiếu GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).',
      });
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const linkUserId = extractLinkUserId(req);
    const state = signOAuthState({ provider: 'google', nonce, linkUserId });
    setStateCookie(res, nonce, req);

    const redirectUri = `${getBaseUrl(req)}/api/auth/google/callback`;
    const params = new URLSearchParams({
      client_id: cfg.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      state,
    });

    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  router.get('/google/callback', async (req, res) => {
    clearStateCookie(res, req);

    if (req.query.error) {
      return redirectWithHash(res, { oauth_error: 'Bạn đã hủy đăng nhập bằng Google.' });
    }

    const statePayload = verifyOAuthState(req, 'google');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!statePayload || !code) {
      return redirectWithHash(res, {
        oauth_error: 'Phiên đăng nhập Google không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
      });
    }

    const cfg = getOAuthConfig();
    const redirectUri = `${getBaseUrl(req)}/api/auth/google/callback`;

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: cfg.googleClientId,
          client_secret: cfg.googleClientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        console.error('[OAUTH] Google token exchange failed:', tokenData);
        return redirectWithHash(res, { oauth_error: 'Không xác thực được tài khoản Google.' });
      }

      const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = await profileRes.json();
      if (!profileRes.ok || !profile.sub) {
        console.error('[OAUTH] Google userinfo failed:', profile);
        return redirectWithHash(res, { oauth_error: 'Không lấy được thông tin tài khoản Google.' });
      }

      const avatarDataUrl = await fetchAvatarAsDataUrl(profile.picture);

      let user;
      if (statePayload.linkUserId) {
        user = await db.linkOAuthToUser({
          userId: statePayload.linkUserId,
          provider: 'google',
          providerId: profile.sub,
          email: profile.email || null,
          avatar: avatarDataUrl,
        });
      } else {
        const result = await db.findOrCreateOAuthUser({
          provider: 'google',
          providerId: profile.sub,
          displayName: profile.name || profile.given_name || '',
          email: profile.email || null,
          avatar: avatarDataUrl,
        });
        user = result.user;
      }

      if (!user) {
        return redirectWithHash(res, { oauth_error: 'Không tìm thấy tài khoản để liên kết.' });
      }

      const appToken = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, {
        expiresIn: '30d',
      });

      return redirectWithHash(res, {
        oauth_token: appToken,
        oauth_provider: 'google',
        oauth_linked: statePayload.linkUserId ? '1' : '',
      });
    } catch (err) {
      if (err && err.code === 'OAUTH_ALREADY_LINKED') {
        return redirectWithHash(res, {
          oauth_error: 'Tài khoản Google này đã được liên kết với người chơi khác.',
        });
      }
      console.error('[OAUTH] Lỗi đăng nhập Google:', err);
      return redirectWithHash(res, {
        oauth_error: 'Có lỗi xảy ra khi đăng nhập bằng Google. Vui lòng thử lại.',
      });
    }
  });

  // ---- Facebook OAuth 2.0 + Friends Sync ----
  router.get('/facebook', (req, res) => {
    const cfg = getOAuthConfig();
    if (!cfg.facebookAppId || !cfg.facebookAppSecret) {
      return redirectWithHash(res, {
        oauth_error:
          'Đăng nhập Facebook chưa được cấu hình trên máy chủ (thiếu FACEBOOK_APP_ID / FACEBOOK_APP_SECRET).',
      });
    }

    const nonce = crypto.randomBytes(16).toString('hex');
    const linkUserId = extractLinkUserId(req);
    const state = signOAuthState({ provider: 'facebook', nonce, linkUserId });
    setStateCookie(res, nonce, req);

    const redirectUri = `${getBaseUrl(req)}/api/auth/facebook/callback`;
    const params = new URLSearchParams({
      client_id: cfg.facebookAppId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'public_profile,user_friends',
      state,
    });

    res.redirect(
      `https://www.facebook.com/${cfg.facebookGraphVersion}/dialog/oauth?${params.toString()}`
    );
  });

  router.get('/facebook/callback', async (req, res) => {
    clearStateCookie(res, req);

    if (req.query.error) {
      return redirectWithHash(res, { oauth_error: 'Bạn đã hủy đăng nhập bằng Facebook.' });
    }

    const statePayload = verifyOAuthState(req, 'facebook');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!statePayload || !code) {
      return redirectWithHash(res, {
        oauth_error: 'Phiên đăng nhập Facebook không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
      });
    }

    const cfg = getOAuthConfig();
    const redirectUri = `${getBaseUrl(req)}/api/auth/facebook/callback`;

    try {
      const tokenParams = new URLSearchParams({
        client_id: cfg.facebookAppId,
        client_secret: cfg.facebookAppSecret,
        redirect_uri: redirectUri,
        code,
      });
      const tokenRes = await fetch(
        `https://graph.facebook.com/${cfg.facebookGraphVersion}/oauth/access_token?${tokenParams.toString()}`
      );
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        console.error('[OAUTH] Facebook token exchange failed:', tokenData);
        return redirectWithHash(res, { oauth_error: 'Không xác thực được tài khoản Facebook.' });
      }

      const fbAccessToken = tokenData.access_token;
      const profileRes = await fetch(
        `https://graph.facebook.com/${cfg.facebookGraphVersion}/me` +
          `?fields=id,name,picture.width(200).height(200)&access_token=${encodeURIComponent(fbAccessToken)}`
      );
      const profile = await profileRes.json();
      if (!profileRes.ok || !profile.id) {
        console.error('[OAUTH] Facebook /me failed:', profile);
        return redirectWithHash(res, { oauth_error: 'Không lấy được thông tin tài khoản Facebook.' });
      }

      const picUrl = profile.picture && profile.picture.data ? profile.picture.data.url : null;
      const avatarDataUrl = await fetchAvatarAsDataUrl(picUrl);

      let user;
      if (statePayload.linkUserId) {
        user = await db.linkOAuthToUser({
          userId: statePayload.linkUserId,
          provider: 'facebook',
          providerId: profile.id,
          email: null,
          avatar: avatarDataUrl,
          facebookAccessToken: fbAccessToken,
        });
      } else {
        const result = await db.findOrCreateOAuthUser({
          provider: 'facebook',
          providerId: profile.id,
          displayName: profile.name || '',
          email: null,
          avatar: avatarDataUrl,
          facebookAccessToken: fbAccessToken,
        });
        user = result.user;
      }

      if (!user) {
        return redirectWithHash(res, { oauth_error: 'Không tìm thấy tài khoản để liên kết.' });
      }

      // Auto-sync mutual Facebook friends who also play this game
      let fbSynced = 0;
      let fbMatched = 0;
      try {
        const syncRes = await syncFacebookFriendsForUserId(user.id, {
          emitToUser,
          accessTokenOverride: fbAccessToken,
        });
        if (syncRes.ok) {
          fbSynced = syncRes.addedCount || 0;
          fbMatched = syncRes.matchedCount || 0;
        }
      } catch (syncErr) {
        console.error('[OAUTH] Không thể đồng bộ bạn bè Facebook lúc đăng nhập:', syncErr.message);
      }

      const appToken = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, {
        expiresIn: '30d',
      });

      return redirectWithHash(res, {
        oauth_token: appToken,
        oauth_provider: 'facebook',
        oauth_linked: statePayload.linkUserId ? '1' : '',
        fb_synced: fbSynced > 0 ? String(fbSynced) : '',
        fb_matched: fbMatched > 0 ? String(fbMatched) : '',
      });
    } catch (err) {
      if (err && err.code === 'OAUTH_ALREADY_LINKED') {
        return redirectWithHash(res, {
          oauth_error: 'Tài khoản Facebook này đã được liên kết với người chơi khác.',
        });
      }
      console.error('[OAUTH] Lỗi đăng nhập Facebook:', err);
      return redirectWithHash(res, {
        oauth_error: 'Có lỗi xảy ra khi đăng nhập bằng Facebook. Vui lòng thử lại.',
      });
    }
  });

  return router;
}

module.exports = {
  createOAuthRouter,
  getProvidersStatus,
  syncFacebookFriendsForUserId,
};
