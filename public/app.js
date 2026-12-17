(() => {
  const BOARD_SIZE = 10;
  const COL_LABELS = Array.from({ length: BOARD_SIZE }, (_, i) => String(i + 1));
  const ROW_LABELS = Array.from({ length: BOARD_SIZE }, (_, i) => String.fromCharCode(65 + i));

  const state = {
    token: localStorage.getItem('bs_token') || null,
    userId: null,
    username: localStorage.getItem('bs_username') || null,
    avatar: null,
    hasGoogle: false,
    hasFacebook: false,
    oauthProviders: { google: null, facebook: null },
    opponentAvatar: null,
    draftAvatar: null,
    isGuest: false,
    wins: 0,
    losses: 0,
    socket: null,
    roomId: null,
    pendingRoomCode: null,
    privateRoom: null, // { code, isHost, self, opponent }
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    invitedFriendIds: new Set(),
    shipsToPlace: [],
    placedShips: {}, // name -> { cells: [[x,y]...] }
    placementHistory: [], // thứ tự tên các tàu vừa đặt để hoàn tác từng chiếc
    selectedShip: null,
    orientation: 'h', // 'h' | 'v'
    myTurn: false,
    sunkOwn: new Set(),      // tàu của ta đã chìm
    sunkEnemy: new Set(),    // tàu địch ta đã bắn chìm
    revealedEnemyShips: [],  // hạm đội địch lộ ra khi kết thúc trận
  };

  // ---------------- Utility ----------------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  function showScreen(id) {
    $$('.screen').forEach((s) => s.classList.remove('active'));
    $(`#${id}`).classList.add('active');
  }

  function toast(message, ms = 3200) {
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, ms);
  }

  function apiBase() {
    return window.location.origin;
  }

  // ---------------- Figma Make style battle effects ----------------
  let shotEffectId = 0;
  let turnBannerTimer = null;

  function showTurnBanner(title, sub, tone = 'blue') {
    const banner = $('#turn-banner');
    const main = $('#turn-banner-main');
    const titleEl = $('#turn-banner-title');
    const subEl = $('#turn-banner-sub');
    if (!banner || !main) return;

    clearTimeout(turnBannerTimer);
    banner.dataset.tone = tone;
    titleEl.textContent = title;
    subEl.textContent = sub;
    banner.hidden = false;
    banner.classList.remove('turn-banner-play');
    void banner.offsetWidth;
    banner.classList.add('turn-banner-play');
    turnBannerTimer = setTimeout(() => {
      banner.hidden = true;
      banner.classList.remove('turn-banner-play');
    }, 1900);
  }

  function shotPoint(grid, x, y) {
    const cell = gridCell(grid.id, x, y);
    if (!cell) return null;
    return {
      x: cell.offsetLeft + cell.offsetWidth / 2,
      y: cell.offsetTop + cell.offsetHeight / 2,
    };
  }

  function makeParticle(className, vars = {}) {
    const el = document.createElement('i');
    el.className = className;
    Object.entries(vars).forEach(([key, value]) => el.style.setProperty(key, value));
    return el;
  }

  function showShotEffect(gridId, x, y, isHit) {
    const grid = $(`#${gridId}`);
    if (!grid) return;
    const point = shotPoint(grid, x, y);
    if (!point) return;

    const effect = document.createElement('div');
    effect.className = `shot-effect ${isHit ? 'shot-explosion' : 'shot-splash'}`;
    effect.dataset.effectId = String(++shotEffectId);
    effect.style.left = `${point.x}px`;
    effect.style.top = `${point.y}px`;

    if (isHit) {
      // Big flash + multiple shockwaves + fire/debris/smoke, matching Figma Make.
      effect.innerHTML = `
        <span class="explosion-flash"></span>
        <span class="explosion-ring r1"></span>
        <span class="explosion-ring r2"></span>
        <span class="explosion-ring r3"></span>
        <span class="explosion-core"></span>
        <span class="explosion-hit-x">×</span>
      `;
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + Math.random() * .2;
        const d = 22 + Math.random() * 42;
        effect.appendChild(makeParticle('explosion-particle', {
          '--ex': `${Math.cos(a) * d}px`,
          '--ey': `${Math.sin(a) * d}px`,
          '--delay': `${Math.random() * .1}s`,
          '--dur': `${.5 + Math.random() * .4}s`,
          '--size': `${3 + Math.random() * 7}px`,
        }));
      }
      for (let i = 0; i < 8; i++) {
        effect.appendChild(makeParticle('explosion-smoke', {
          '--sx': `${(i - 3.5) * 9}px`,
          '--delay': `${.05 + i * .07}s`,
          '--size': `${16 + Math.random() * 18}px`,
        }));
      }
    } else {
      effect.innerHTML = `
        <span class="splash-column main"></span>
        <span class="splash-column left"></span>
        <span class="splash-column right"></span>
        <span class="splash-ring sr1"></span>
        <span class="splash-ring sr2"></span>
        <span class="splash-ring sr3"></span>
        <span class="splash-foam"></span>
      `;
      const colors = ['#7ec8f0', '#5ab0e0', '#9adcff', '#4a9fd4', '#b8eaff'];
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2 + Math.random() * .3;
        const d = 15 + Math.random() * 30;
        effect.appendChild(makeParticle('splash-drop', {
          '--tx': `${Math.cos(a) * d}px`,
          '--ty': `${-(30 + Math.random() * 50)}px`,
          '--delay': `${Math.random() * .15}s`,
          '--dur': `${.6 + Math.random() * .4}s`,
          '--size': `${2 + Math.random() * 5}px`,
          '--drop-color': colors[i % colors.length],
        }));
      }
    }

    grid.appendChild(effect);
    const duration = isHit ? 1450 : 1150;
    setTimeout(() => effect.remove(), duration);
  }

  // ---------------- Auth screen ----------------
  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      $('#form-login').hidden = tab !== 'login';
      $('#form-register').hidden = tab !== 'register';
    });
  });

  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('#login-username').value.trim();
    const password = $('#login-password').value;
    $('#login-error').textContent = '';
    try {
      const res = await fetch(`${apiBase()}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) { $('#login-error').textContent = data.error || 'Đăng nhập thất bại.'; return; }
      onAuthSuccess(data);
    } catch (err) {
      $('#login-error').textContent = 'Không kết nối được máy chủ.';
    }
  });

  $('#form-register').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('#register-username').value.trim();
    const password = $('#register-password').value;
    $('#register-error').textContent = '';
    try {
      const res = await fetch(`${apiBase()}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) { $('#register-error').textContent = data.error || 'Tạo tài khoản thất bại.'; return; }
      onAuthSuccess(data);
    } catch (err) {
      $('#register-error').textContent = 'Không kết nối được máy chủ.';
    }
  });

  // ---------------- Social OAuth (Google / Facebook) ----------------
  async function loadOAuthProviders() {
    try {
      const res = await fetch(`${apiBase()}/api/auth/providers`);
      if (!res.ok) return;
      const data = await res.json();
      state.oauthProviders = {
        google: Boolean(data.google),
        facebook: Boolean(data.facebook),
      };
    } catch {}
  }

  function startOAuthLogin(provider, { link = false } = {}) {
    const errEl = $('#oauth-error');
    if (errEl) errEl.textContent = '';

    if (state.oauthProviders[provider] === false) {
      const msg =
        provider === 'google'
          ? 'Đăng nhập Google chưa được cấu hình trên máy chủ (cần thêm GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET).'
          : 'Đăng nhập Facebook chưa được cấu hình trên máy chủ (cần thêm FACEBOOK_APP_ID và FACEBOOK_APP_SECRET).';
      if (errEl && !link) errEl.textContent = msg;
      toast(msg, 5000);
      return;
    }

    const url = new URL(`${apiBase()}/api/auth/${provider}`);
    if (link && state.token) {
      url.searchParams.set('linkToken', state.token);
    }
    window.location.href = url.toString();
  }

  $('#btn-login-google').addEventListener('click', () => startOAuthLogin('google'));
  $('#btn-login-facebook').addEventListener('click', () => startOAuthLogin('facebook'));

  $('#btn-guest').addEventListener('click', () => {
    state.token = null;
    state.userId = null;
    state.username = null;
    state.avatar = null;
    state.hasGoogle = false;
    state.hasFacebook = false;
    state.opponentAvatar = null;
    state.isGuest = true;
    state.wins = 0;
    state.losses = 0;
    state.friends = [];
    state.incomingRequests = [];
    state.outgoingRequests = [];
    syncFriendsDockVisibility();
    connectSocket();
    showScreen('screen-lobby');
  });

  $('#btn-logout').addEventListener('click', () => {
    localStorage.removeItem('bs_token');
    localStorage.removeItem('bs_username');
    if (state.socket) state.socket.disconnect();
    state.token = null;
    state.userId = null;
    state.username = null;
    state.avatar = null;
    state.hasGoogle = false;
    state.hasFacebook = false;
    state.opponentAvatar = null;
    state.isGuest = false;
    state.privateRoom = null;
    state.pendingRoomCode = null;
    state.friends = [];
    state.incomingRequests = [];
    state.outgoingRequests = [];
    state.invitedFriendIds.clear();
    $('#topbar-user').hidden = true;
    $('#friends-dock').hidden = true;
    setFriendsPanelOpen(false);
    closeInviteModal();
    closeAvatarModal();
    $('#room-invite-stack').innerHTML = '';
    showScreen('screen-auth');
  });

  function onAuthSuccess(data) {
    state.token = data.token;
    state.username = data.username;
    state.avatar = data.avatar || null;
    state.hasGoogle = Boolean(data.hasGoogle);
    state.hasFacebook = Boolean(data.hasFacebook);
    state.isGuest = false;
    state.wins = data.wins || 0;
    state.losses = data.losses || 0;
    localStorage.setItem('bs_token', data.token);
    localStorage.setItem('bs_username', data.username);
    updateTopbar();
    syncFriendsDockVisibility();
    fetchFriends();
    connectSocket();
    showScreen('screen-lobby');
  }

  function updateTopbar() {
    if (!state.username) { $('#topbar-user').hidden = true; return; }
    $('#topbar-user').hidden = false;
    const nameEl = $('#user-name-display');
    nameEl.textContent = state.username;
    nameEl.title = state.isGuest || !state.token ? state.username : `${state.username} — Bấm để đổi tên hoặc ảnh đại diện`;
    $('#user-stats-display').textContent = `${state.wins}T - ${state.losses}B`;
    renderAvatarElement($('#topbar-avatar'), state.avatar, state.username);
    const avatarBtn = $('#btn-open-avatar');
    const isGuest = state.isGuest || !state.token;
    avatarBtn.classList.toggle('is-guest', isGuest);
    nameEl.classList.toggle('editable', !isGuest);
    avatarBtn.title = isGuest ? 'Đăng nhập để đổi ảnh đại diện' : 'Đổi tên & ảnh đại diện';
  }

  async function refreshMyStats() {
    if (!state.token) return;
    try {
      const res = await fetch(`${apiBase()}/api/me`, {
        headers: { Authorization: `Bearer ${state.token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      state.avatar = data.avatar || null;
      state.hasGoogle = Boolean(data.hasGoogle);
      state.hasFacebook = Boolean(data.hasFacebook);
      state.wins = data.wins || 0;
      state.losses = data.losses || 0;
      updateTopbar();
      syncFacebookFriendsBar();
    } catch {}
  }

  // ---------------- Avatar Helpers & Picker Modal ----------------
  const AVATAR_PRESETS = [
    { id: 'preset:captain', icon: '👨‍✈️', label: 'Thuyền trưởng', bg: 'linear-gradient(145deg, #2b6cb0, #1a365d)' },
    { id: 'preset:anchor',  icon: '⚓',   label: 'Mỏ neo',       bg: 'linear-gradient(145deg, #3c8ed6, #1d5791)' },
    { id: 'preset:ship',    icon: '🚢',   label: 'Chiến hạm',    bg: 'linear-gradient(145deg, #0ea5e9, #0369a1)' },
    { id: 'preset:pirate',  icon: '🏴‍☠️', label: 'Hải tặc',      bg: 'linear-gradient(145deg, #475569, #0f172a)' },
    { id: 'preset:shark',   icon: '🦈',   label: 'Cá mập',       bg: 'linear-gradient(145deg, #06b6d4, #155e75)' },
    { id: 'preset:octopus', icon: '🐙',   label: 'Bạch tuộc',    bg: 'linear-gradient(145deg, #ec4899, #9d174d)' },
    { id: 'preset:whale',   icon: '🐳',   label: 'Cá voi',       bg: 'linear-gradient(145deg, #38bdf8, #1d4ed8)' },
    { id: 'preset:dolphin', icon: '🐬',   label: 'Cá heo',       bg: 'linear-gradient(145deg, #2dd4bf, #0f766e)' },
    { id: 'preset:compass', icon: '🧭',   label: 'La bàn',       bg: 'linear-gradient(145deg, #f59e0b, #b45309)' },
    { id: 'preset:crab',    icon: '🦀',   label: 'Cua biển',     bg: 'linear-gradient(145deg, #f97316, #c2410c)' },
    { id: 'preset:eagle',   icon: '🦅',   label: 'Đại bàng',     bg: 'linear-gradient(145deg, #8b5cf6, #4c1d95)' },
    { id: 'preset:star',    icon: '⭐',   label: 'Đô đốc',       bg: 'linear-gradient(145deg, #eab308, #a16207)' },
  ];

  const AVATAR_PRESET_MAP = new Map([
    ...AVATAR_PRESETS.map((p) => [p.id, p]),
    ['preset:bot', { id: 'preset:bot', icon: '🤖', label: 'Máy (AI)', bg: 'linear-gradient(145deg, #64748b, #1e293b)' }],
  ]);

  function avatarInitial(name) {
    const clean = String(name || '').trim();
    return clean ? clean[0].toUpperCase() : '⚓';
  }

  function renderAvatarElement(el, avatar, username) {
    if (!el) return;
    el.innerHTML = '';
    el.style.background = '';
    el.classList.remove('has-image', 'has-preset');

    const val = typeof avatar === 'string' ? avatar.trim() : '';
    if (val.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.className = 'avatar-img';
      img.src = val;
      img.alt = username ? `Ảnh đại diện của ${username}` : 'Ảnh đại diện';
      el.classList.add('has-image');
      el.appendChild(img);
      return;
    }

    const preset = AVATAR_PRESET_MAP.get(val);
    if (preset) {
      el.style.background = preset.bg;
      el.classList.add('has-preset');
      el.textContent = preset.icon;
      return;
    }

    el.textContent = avatarInitial(username);
  }

  function createAvatarNode(avatar, username, sizeClass = 'avatar-sm') {
    const el = document.createElement('span');
    el.className = `avatar-circle ${sizeClass}`;
    renderAvatarElement(el, avatar, username);
    return el;
  }

  function buildAvatarPresetGrid() {
    const grid = $('#avatar-preset-grid');
    if (!grid || grid.childElementCount > 0) return;

    for (const preset of AVATAR_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'avatar-preset-btn';
      btn.dataset.presetId = preset.id;
      btn.title = preset.label;
      btn.setAttribute('aria-label', preset.label);

      const circle = document.createElement('span');
      circle.className = 'avatar-circle has-preset';
      circle.style.background = preset.bg;
      circle.textContent = preset.icon;

      btn.appendChild(circle);
      btn.addEventListener('click', () => {
        state.draftAvatar = preset.id;
        $('#avatar-modal-error').textContent = '';
        renderAvatarModalPreview();
      });
      grid.appendChild(btn);
    }
  }

  function renderAvatarModalPreview() {
    renderAvatarElement($('#avatar-modal-preview'), state.draftAvatar, state.username);
    $$('.avatar-preset-btn').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.presetId === state.draftAvatar);
    });
  }

  function openAvatarModal() {
    if (state.isGuest || !state.token) {
      toast('Vui lòng đăng nhập tài khoản để đổi tên hoặc ảnh đại diện.');
      return;
    }
    buildAvatarPresetGrid();
    state.draftAvatar = state.avatar || null;
    const nameInput = $('#profile-username-input');
    if (nameInput) nameInput.value = state.username || '';
    $('#avatar-modal-error').textContent = '';
    $('#avatar-file-input').value = '';
    renderAvatarModalPreview();
    $('#avatar-modal').hidden = false;
  }

  function closeAvatarModal() {
    const modal = $('#avatar-modal');
    if (modal) modal.hidden = true;
  }

  function processAvatarFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('Vui lòng chọn tệp hình ảnh hợp lệ (PNG, JPG, WebP, GIF).'));
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        reject(new Error('Tệp ảnh quá lớn (tối đa 10MB).'));
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh này.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Không thể tải ảnh. Vui lòng thử ảnh khác.'));
        img.onload = () => {
          const targetSize = 192;
          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Trình duyệt không hỗ trợ xử lý ảnh.'));
            return;
          }

          const side = Math.min(img.width, img.height);
          const sx = (img.width - side) / 2;
          const sy = (img.height - side) / 2;
          ctx.clearRect(0, 0, targetSize, targetSize);
          ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

          // Try WebP first (supports transparency & smallest size), fallback to JPEG
          let dataUrl = canvas.toDataURL('image/webp', 0.85);
          if (!dataUrl.startsWith('data:image/webp')) {
            ctx.fillStyle = '#e6f1f8';
            ctx.fillRect(0, 0, targetSize, targetSize);
            ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
            dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          }

          if (dataUrl.length > 180000) {
            const mime = dataUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
            dataUrl = canvas.toDataURL(mime, 0.65);
          }
          if (dataUrl.length > 195000) {
            reject(new Error('Ảnh sau khi nén vẫn quá lớn. Vui lòng chọn ảnh khác.'));
            return;
          }
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function saveAvatar() {
    if (!state.token) return;
    const btn = $('#btn-save-avatar');
    const errEl = $('#avatar-modal-error');
    const nameInput = $('#profile-username-input');
    const nextUsername = nameInput ? nameInput.value.trim() : state.username;
    const usernameChanged = Boolean(nameInput && nextUsername !== state.username);
    const avatarChanged = (state.draftAvatar || null) !== (state.avatar || null);

    errEl.textContent = '';
    if (usernameChanged && !/^[a-zA-Z0-9_]{3,32}$/.test(nextUsername)) {
      errEl.textContent = 'Tên người chơi phải dài 3–32 ký tự, chỉ gồm chữ không dấu, số và dấu gạch dưới (_).';
      return;
    }
    if (!usernameChanged && !avatarChanged) {
      closeAvatarModal();
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Đang lưu...';

    try {
      if (usernameChanged) {
        const nameRes = await fetch(`${apiBase()}/api/me/username`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${state.token}`,
          },
          body: JSON.stringify({ username: nextUsername }),
        });
        const nameData = await nameRes.json();
        if (!nameRes.ok) {
          errEl.textContent = nameData.error || 'Không thể đổi tên người chơi.';
          return;
        }
        state.username = nameData.username;
        if (nameData.token) {
          state.token = nameData.token;
          localStorage.setItem('bs_token', nameData.token);
        }
        localStorage.setItem('bs_username', state.username);
        if (state.privateRoom && state.privateRoom.self) {
          state.privateRoom.self.username = state.username;
        }
      }

      if (avatarChanged) {
        const res = await fetch(`${apiBase()}/api/me/avatar`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${state.token}`,
          },
          body: JSON.stringify({ avatar: state.draftAvatar }),
        });
        const data = await res.json();
        if (!res.ok) {
          errEl.textContent = data.error || 'Không thể lưu ảnh đại diện.';
          return;
        }
        state.avatar = data.avatar || null;
        if (state.privateRoom && state.privateRoom.self) {
          state.privateRoom.self.avatar = state.avatar;
        }
      }

      updateTopbar();
      if (state.privateRoom && state.privateRoom.self) {
        renderPrivateRoom();
      }
      renderAvatarElement($('#battle-self-avatar'), state.avatar, state.username);
      closeAvatarModal();
      toast(usernameChanged && avatarChanged ? 'Đã cập nhật hồ sơ!' : usernameChanged ? 'Đã đổi tên người chơi!' : 'Đã cập nhật ảnh đại diện!');
    } catch {
      errEl.textContent = 'Không kết nối được máy chủ.';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Lưu thay đổi';
    }
  }

  $('#btn-open-avatar').addEventListener('click', openAvatarModal);
  $('#user-name-display').addEventListener('click', () => {
    if (!state.isGuest && state.token) openAvatarModal();
  });
  $('#room-self-avatar').addEventListener('click', () => {
    if (!state.isGuest && state.token) openAvatarModal();
  });
  $('#btn-close-avatar-modal').addEventListener('click', closeAvatarModal);
  $('#btn-cancel-avatar').addEventListener('click', closeAvatarModal);
  $('#avatar-modal').addEventListener('click', (e) => {
    if (e.target === $('#avatar-modal')) closeAvatarModal();
  });
  $('#btn-avatar-reset').addEventListener('click', () => {
    state.draftAvatar = null;
    $('#avatar-modal-error').textContent = '';
    $('#avatar-file-input').value = '';
    renderAvatarModalPreview();
  });
  $('#avatar-file-input').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    $('#avatar-modal-error').textContent = '';
    try {
      const dataUrl = await processAvatarFile(file);
      state.draftAvatar = dataUrl;
      renderAvatarModalPreview();
    } catch (err) {
      $('#avatar-modal-error').textContent = err.message || 'Không xử lý được ảnh.';
    }
  });
  $('#btn-save-avatar').addEventListener('click', saveAvatar);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#avatar-modal').hidden) {
      closeAvatarModal();
    }
  });

  // ---------------- Friends & Social UI ----------------
  const PRESENCE_TEXT = {
    online: 'Trực tuyến',
    in_room: 'Đang trong phòng',
    in_game: 'Đang trong trận',
    offline: 'Ngoại tuyến',
  };

  function syncFacebookFriendsBar() {
    const syncBtn = $('#btn-sync-fb-friends');
    const linkBtn = $('#btn-link-fb-friends');
    if (!syncBtn || !linkBtn) return;

    if (state.isGuest || !state.token) {
      syncBtn.hidden = true;
      linkBtn.hidden = true;
      return;
    }

    syncBtn.hidden = !state.hasFacebook;
    linkBtn.hidden = state.hasFacebook;
  }

  function syncFriendsDockVisibility() {
    const dock = $('#friends-dock');
    const guestNote = $('#friends-guest-note');
    const authBody = $('#friends-auth-body');
    const onlinePill = $('#friends-online-count');

    dock.hidden = false;
    if (state.isGuest || !state.token) {
      guestNote.hidden = false;
      authBody.hidden = true;
      onlinePill.hidden = true;
      $('#friends-req-badge').hidden = true;
    } else {
      guestNote.hidden = true;
      authBody.hidden = false;
      onlinePill.hidden = false;
      syncFacebookFriendsBar();
      renderFriendsPanel();
    }
  }

  function setFriendsPanelOpen(open) {
    const panel = $('#friends-panel');
    const toggle = $('#btn-friends-toggle');
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open && state.token) {
      fetchFriends();
    }
  }

  $('#btn-friends-toggle').addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !$('#friends-panel').hidden;
    setFriendsPanelOpen(!isOpen);
  });

  document.addEventListener('click', (e) => {
    const dock = $('#friends-dock');
    const panel = $('#friends-panel');
    if (!panel.hidden && dock && !dock.contains(e.target)) {
      setFriendsPanelOpen(false);
    }
  });

  function setFriendFeedback(msg, tone = '') {
    const el = $('#friend-feedback');
    el.textContent = msg || '';
    el.className = 'friend-feedback' + (tone ? ` ${tone}` : '');
  }

  async function fetchFriends() {
    if (!state.token) return;
    try {
      const res = await fetch(`${apiBase()}/api/friends`, {
        headers: { Authorization: `Bearer ${state.token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      state.friends = Array.isArray(data.friends) ? data.friends : [];
      state.incomingRequests = Array.isArray(data.incoming) ? data.incoming : [];
      state.outgoingRequests = Array.isArray(data.outgoing) ? data.outgoing : [];
      renderFriendsPanel();
      if (!$('#invite-modal').hidden) {
        renderInviteModal();
      }
    } catch {}
  }

  function sortFriendsInPlace() {
    const rank = { online: 0, in_room: 1, in_game: 2, offline: 3 };
    state.friends.sort((a, b) => {
      const diff = (rank[a.presence] ?? 3) - (rank[b.presence] ?? 3);
      if (diff !== 0) return diff;
      return a.username.localeCompare(b.username);
    });
  }

  function canInviteNow() {
    return Boolean(
      state.token &&
      state.privateRoom &&
      state.privateRoom.isHost &&
      !state.privateRoom.opponent
    );
  }

  function sendRoomInvite(friendId) {
    if (!canInviteNow()) {
      toast('Hãy tạo phòng riêng trước khi mời bạn bè.');
      return;
    }
    state.socket.emit('invite_friend', {
      friendId,
      code: state.privateRoom.code,
    });
  }

  function renderFriendsPanel() {
    const onlineCount = state.friends.filter((f) => f.online).length;
    $('#friends-online-num').textContent = String(onlineCount);
    $('#friends-total-count').textContent = String(state.friends.length);

    const incomingCount = state.incomingRequests.length;
    const reqBadge = $('#friends-req-badge');
    reqBadge.textContent = String(incomingCount);
    reqBadge.hidden = incomingCount === 0;

    // Incoming friend requests
    const incSec = $('#friends-incoming-section');
    const incList = $('#friends-incoming-list');
    $('#friends-incoming-count').textContent = String(incomingCount);
    incSec.hidden = incomingCount === 0;
    incList.innerHTML = '';

    for (const req of state.incomingRequests) {
      const row = document.createElement('div');
      row.className = 'friend-row';

      const info = document.createElement('div');
      info.className = 'friend-info';
      const avatarEl = createAvatarNode(req.avatar, req.username, 'avatar-sm');
      const meta = document.createElement('div');
      meta.className = 'friend-meta';
      const name = document.createElement('span');
      name.className = 'friend-name';
      name.textContent = req.username;
      const sub = document.createElement('span');
      sub.className = 'friend-sub';
      sub.textContent = `${req.wins}T - ${req.losses}B`;
      meta.append(name, sub);
      info.append(avatarEl, meta);

      const actions = document.createElement('div');
      actions.className = 'friend-actions';

      const btnAccept = document.createElement('button');
      btnAccept.type = 'button';
      btnAccept.className = 'btn-mini accept';
      btnAccept.textContent = 'Đồng ý';
      btnAccept.addEventListener('click', () => respondFriendRequest(req.friendshipId, true));

      const btnDecline = document.createElement('button');
      btnDecline.type = 'button';
      btnDecline.className = 'btn-mini';
      btnDecline.textContent = 'Từ chối';
      btnDecline.addEventListener('click', () => respondFriendRequest(req.friendshipId, false));

      actions.append(btnAccept, btnDecline);
      row.append(info, actions);
      incList.append(row);
    }

    // Accepted friends
    const list = $('#friends-list');
    const empty = $('#friends-empty');
    list.innerHTML = '';
    empty.hidden = state.friends.length > 0;

    const showInviteBtn = canInviteNow();

    for (const f of state.friends) {
      const row = document.createElement('div');
      row.className = 'friend-row';

      const info = document.createElement('div');
      info.className = 'friend-info';

      const avatarWrap = document.createElement('div');
      avatarWrap.className = 'friend-avatar-wrap';
      const avatarEl = createAvatarNode(f.avatar, f.username, 'avatar-sm');
      const dot = document.createElement('i');
      dot.className = `presence-dot ${f.presence || 'offline'}`;
      avatarWrap.append(avatarEl, dot);

      const meta = document.createElement('div');
      meta.className = 'friend-meta';
      const name = document.createElement('span');
      name.className = 'friend-name';
      name.textContent = f.username;
      const sub = document.createElement('span');
      sub.className = 'friend-sub';
      sub.textContent = `${PRESENCE_TEXT[f.presence] || 'Ngoại tuyến'} · ${f.wins}T-${f.losses}B`;
      meta.append(name, sub);
      info.append(avatarWrap, meta);

      const actions = document.createElement('div');
      actions.className = 'friend-actions';

      if (showInviteBtn && f.online && f.presence !== 'in_game') {
        const invited = state.invitedFriendIds.has(f.id);
        const btnInvite = document.createElement('button');
        btnInvite.type = 'button';
        btnInvite.className = 'btn-mini invite';
        btnInvite.textContent = invited ? 'Đã mời' : 'Mời';
        btnInvite.disabled = invited;
        btnInvite.addEventListener('click', () => sendRoomInvite(f.id));
        actions.append(btnInvite);
      }

      const btnRemove = document.createElement('button');
      btnRemove.type = 'button';
      btnRemove.className = 'btn-mini danger';
      btnRemove.title = 'Xóa bạn bè';
      btnRemove.textContent = '×';
      btnRemove.addEventListener('click', () => removeFriend(f.id, f.username));
      actions.append(btnRemove);

      row.append(info, actions);
      list.append(row);
    }

    // Outgoing friend requests
    const outSec = $('#friends-outgoing-section');
    const outList = $('#friends-outgoing-list');
    $('#friends-outgoing-count').textContent = String(state.outgoingRequests.length);
    outSec.hidden = state.outgoingRequests.length === 0;
    outList.innerHTML = '';

    for (const req of state.outgoingRequests) {
      const row = document.createElement('div');
      row.className = 'friend-row';

      const info = document.createElement('div');
      info.className = 'friend-info';
      const avatarEl = createAvatarNode(req.avatar, req.username, 'avatar-sm');
      const meta = document.createElement('div');
      meta.className = 'friend-meta';
      const name = document.createElement('span');
      name.className = 'friend-name';
      name.textContent = req.username;
      const sub = document.createElement('span');
      sub.className = 'friend-sub';
      sub.textContent = 'Đang chờ xác nhận…';
      meta.append(name, sub);
      info.append(avatarEl, meta);

      const actions = document.createElement('div');
      actions.className = 'friend-actions';
      const btnCancel = document.createElement('button');
      btnCancel.type = 'button';
      btnCancel.className = 'btn-mini';
      btnCancel.textContent = 'Hủy';
      btnCancel.addEventListener('click', () => removeFriend(req.id, req.username, true));
      actions.append(btnCancel);

      row.append(info, actions);
      outList.append(row);
    }
  }

  $('#form-add-friend').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.token) return;
    const input = $('#friend-username-input');
    const username = input.value.trim();
    if (!username) {
      setFriendFeedback('Nhập tên đăng nhập để gửi lời mời.', 'error');
      return;
    }
    setFriendFeedback('Đang gửi lời mời...');
    try {
      const res = await fetch(`${apiBase()}/api/friends/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${state.token}`,
        },
        body: JSON.stringify({ username }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFriendFeedback(data.error || 'Không thể gửi lời mời.', 'error');
        return;
      }
      input.value = '';
      setFriendFeedback(data.message || 'Đã gửi lời mời kết bạn!', 'success');
      fetchFriends();
    } catch {
      setFriendFeedback('Không kết nối được máy chủ.', 'error');
    }
  });

  $('#btn-sync-fb-friends').addEventListener('click', async () => {
    if (!state.token) return;
    const btn = $('#btn-sync-fb-friends');
    btn.disabled = true;
    btn.textContent = 'Đang đồng bộ bạn bè Facebook...';
    setFriendFeedback('');
    try {
      const res = await fetch(`${apiBase()}/api/friends/sync-facebook`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${state.token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setFriendFeedback(data.error || 'Không thể đồng bộ bạn bè Facebook.', 'error');
        if (data.code === 'FB_REAUTH_REQUIRED') {
          toast('Phiên Facebook đã hết hạn. Đang chuyển sang kết nối lại...', 2600);
          setTimeout(() => startOAuthLogin('facebook', { link: true }), 900);
        }
        return;
      }
      setFriendFeedback(data.message || 'Đã đồng bộ bạn bè Facebook!', 'success');
      toast(data.message || 'Đã đồng bộ bạn bè Facebook!');
      fetchFriends();
    } catch {
      setFriendFeedback('Không kết nối được máy chủ.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔄 Đồng bộ bạn bè Facebook';
    }
  });

  $('#btn-link-fb-friends').addEventListener('click', () => {
    if (!state.token) return;
    startOAuthLogin('facebook', { link: true });
  });

  async function respondFriendRequest(friendshipId, accept) {
    if (!state.token) return;
    try {
      const res = await fetch(`${apiBase()}/api/friends/respond`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${state.token}`,
        },
        body: JSON.stringify({ friendshipId, accept }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data.error || 'Không xử lý được lời mời.');
        return;
      }
      toast(data.message || (accept ? 'Đã kết bạn!' : 'Đã từ chối lời mời.'));
      fetchFriends();
    } catch {
      toast('Không kết nối được máy chủ.');
    }
  }

  async function removeFriend(friendId, username, isCancel = false) {
    if (!state.token) return;
    try {
      const res = await fetch(`${apiBase()}/api/friends/${friendId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${state.token}` },
      });
      if (!res.ok) {
        toast('Không thể thực hiện lúc này.');
        return;
      }
      toast(isCancel ? `Đã hủy lời mời gửi tới ${username}.` : `Đã xóa ${username} khỏi danh sách bạn bè.`);
      fetchFriends();
    } catch {
      toast('Không kết nối được máy chủ.');
    }
  }

  // ---------------- Private Room UI & Invite Modal ----------------
  function renderPrivateRoom() {
    const room = state.privateRoom;
    if (!room) return;

    $('#room-code-display').textContent = room.code;
    $('#room-self-name').textContent = room.self.username;
    const selfAvatarEl = $('#room-self-avatar');
    renderAvatarElement(selfAvatarEl, room.self.avatar, room.self.username);
    selfAvatarEl.classList.toggle('editable', !room.self.isGuest);
    selfAvatarEl.title = room.self.isGuest ? '' : 'Bấm để đổi ảnh đại diện';
    $('#room-self-stats').textContent = room.self.isGuest
      ? 'Khách'
      : `${room.self.wins}T - ${room.self.losses}B`;
    $('#room-self-role').textContent = room.isHost ? 'CHỦ PHÒNG (BẠN)' : 'BẠN';

    const inviteSlot = $('#btn-slot-invite');
    const oppCard = $('#room-opponent-card');
    const btnStart = $('#btn-start-room');
    const guestWait = $('#room-guest-wait');
    const btnCancel = $('#btn-cancel-room');
    const btnKick = $('#btn-kick-guest');

    if (room.opponent) {
      inviteSlot.hidden = true;
      oppCard.hidden = false;
      $('#room-opp-name').textContent = room.opponent.username;
      renderAvatarElement($('#room-opp-avatar'), room.opponent.avatar, room.opponent.username);
      $('#room-opp-stats').textContent = room.opponent.isGuest
        ? 'Khách'
        : `${room.opponent.wins}T - ${room.opponent.losses}B`;
      $('#room-opp-role').textContent = room.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG';
      btnKick.hidden = !room.isHost;
      $('#room-subtitle').textContent = room.isHost
        ? 'Đối thủ đã sẵn sàng! Bấm "Bắt đầu trận đấu" để vào dàn trận.'
        : 'Bạn đã vào phòng. Hãy chờ chủ phòng bắt đầu trận đấu.';
    } else {
      inviteSlot.hidden = false;
      oppCard.hidden = true;
      btnKick.hidden = true;
      $('#room-subtitle').textContent = 'Bấm vào ô màu xanh dấu + để mời bạn bè hoặc gửi mã phòng ở trên.';
    }

    if (room.isHost) {
      btnStart.hidden = false;
      btnStart.disabled = !room.opponent;
      guestWait.hidden = true;
      btnCancel.textContent = 'Hủy phòng';
    } else {
      btnStart.hidden = true;
      guestWait.hidden = false;
      btnCancel.textContent = 'Rời phòng';
    }
  }

  function copyCurrentRoomCode() {
    const code = state.privateRoom && state.privateRoom.code;
    if (!code) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(
        () => toast(`Đã sao chép mã phòng: ${code}`),
        () => toast(`Mã phòng của bạn: ${code}`)
      );
    } else {
      toast(`Mã phòng của bạn: ${code}`);
    }
  }

  $('#room-code-badge').addEventListener('click', copyCurrentRoomCode);
  $('#btn-invite-copy-code').addEventListener('click', copyCurrentRoomCode);

  function openInviteModal() {
    if (!state.privateRoom) return;
    $('#invite-modal-code').textContent = state.privateRoom.code;
    $('#invite-modal').hidden = false;
    if (state.token) {
      fetchFriends();
    }
    renderInviteModal();
  }

  function closeInviteModal() {
    $('#invite-modal').hidden = true;
  }

  function renderInviteModal() {
    const guestWarn = $('#invite-guest-warning');
    const list = $('#invite-friends-list');
    const empty = $('#invite-friends-empty');
    list.innerHTML = '';

    if (state.isGuest || !state.token) {
      guestWarn.hidden = false;
      empty.hidden = true;
      return;
    }

    guestWarn.hidden = true;
    const onlineFriends = state.friends.filter((f) => f.online);
    const offlineFriends = state.friends.filter((f) => !f.online);

    if (state.friends.length === 0) {
      empty.textContent = 'Bạn chưa có bạn bè nào. Bấm "+ Thêm bạn bè" bên dưới để kết bạn ngay!';
      empty.hidden = false;
      return;
    }

    if (onlineFriends.length === 0) {
      empty.textContent = 'Hiện chưa có bạn bè nào online. Bạn có thể sao chép mã phòng gửi cho họ!';
      empty.hidden = false;
    } else {
      empty.hidden = true;
    }

    for (const f of [...onlineFriends, ...offlineFriends]) {
      const row = document.createElement('div');
      row.className = 'friend-row';

      const info = document.createElement('div');
      info.className = 'friend-info';

      const avatarWrap = document.createElement('div');
      avatarWrap.className = 'friend-avatar-wrap';
      const avatarEl = createAvatarNode(f.avatar, f.username, 'avatar-sm');
      const dot = document.createElement('i');
      dot.className = `presence-dot ${f.presence || 'offline'}`;
      avatarWrap.append(avatarEl, dot);

      const meta = document.createElement('div');
      meta.className = 'friend-meta';
      const name = document.createElement('span');
      name.className = 'friend-name';
      name.textContent = f.username;
      const sub = document.createElement('span');
      sub.className = 'friend-sub';
      sub.textContent = `${PRESENCE_TEXT[f.presence] || 'Ngoại tuyến'} · ${f.wins}T-${f.losses}B`;
      meta.append(name, sub);
      info.append(avatarWrap, meta);

      const actions = document.createElement('div');
      actions.className = 'friend-actions';

      const btn = document.createElement('button');
      btn.type = 'button';
      if (!f.online) {
        btn.className = 'btn-mini';
        btn.textContent = 'Ngoại tuyến';
        btn.disabled = true;
      } else if (f.presence === 'in_game') {
        btn.className = 'btn-mini';
        btn.textContent = 'Đang đấu';
        btn.disabled = true;
      } else if (state.invitedFriendIds.has(f.id)) {
        btn.className = 'btn-mini invite';
        btn.textContent = 'Đã mời ✓';
        btn.disabled = true;
      } else {
        btn.className = 'btn-mini invite';
        btn.textContent = 'Mời vào phòng';
        btn.addEventListener('click', () => sendRoomInvite(f.id));
      }

      actions.append(btn);
      row.append(info, actions);
      list.append(row);
    }
  }

  $('#btn-slot-invite').addEventListener('click', openInviteModal);
  $('#btn-close-invite-modal').addEventListener('click', closeInviteModal);
  $('#invite-modal').addEventListener('click', (e) => {
    if (e.target === $('#invite-modal')) closeInviteModal();
  });
  $('#btn-invite-open-add').addEventListener('click', () => {
    closeInviteModal();
    setFriendsPanelOpen(true);
    if (state.token) {
      setTimeout(() => $('#friend-username-input').focus(), 40);
    }
  });

  function showIncomingRoomInvite({ code, fromId, fromUsername, fromAvatar }) {
    const stack = $('#room-invite-stack');
    const cardId = `invite-${code}-${fromId}`;
    const existing = document.getElementById(cardId);
    if (existing) existing.remove();

    const card = document.createElement('div');
    card.className = 'room-invite-card';
    card.id = cardId;

    const head = document.createElement('div');
    head.className = 'room-invite-head';
    const avatarEl = createAvatarNode(fromAvatar, fromUsername, 'avatar-sm');

    const text = document.createElement('div');
    text.className = 'room-invite-text';
    const strongName = document.createElement('strong');
    strongName.textContent = fromUsername;
    const strongCode = document.createElement('strong');
    strongCode.textContent = code;
    text.append(strongName, ' mời bạn vào phòng ', strongCode);
    head.append(avatarEl, text);

    const actions = document.createElement('div');
    actions.className = 'room-invite-actions';

    const btnJoin = document.createElement('button');
    btnJoin.type = 'button';
    btnJoin.className = 'btn-mini accept';
    btnJoin.textContent = 'Vào phòng';
    btnJoin.addEventListener('click', () => {
      card.remove();
      state.socket.emit('join_room', { code });
    });

    const btnDecline = document.createElement('button');
    btnDecline.type = 'button';
    btnDecline.className = 'btn-mini';
    btnDecline.textContent = 'Từ chối';
    btnDecline.addEventListener('click', () => {
      card.remove();
      state.socket.emit('decline_room_invite', { code, fromId });
    });

    actions.append(btnJoin, btnDecline);
    card.append(head, actions);
    stack.append(card);

    setTimeout(() => {
      if (card.parentNode) card.remove();
    }, 45000);
  }

  // ---------------- Socket connection ----------------
  function connectSocket() {
    if (state.socket) state.socket.disconnect();
    state.socket = io({ auth: { token: state.token || undefined } });
    const s = state.socket;

    s.on('welcome', ({ id, username, avatar, wins, losses, isGuest }) => {
      state.userId = id || null;
      state.isGuest = Boolean(isGuest);
      if (isGuest) {
        state.username = username;
        state.avatar = null;
      } else {
        if (username) {
          state.username = username;
          localStorage.setItem('bs_username', username);
        }
        state.avatar = avatar || null;
        state.wins = wins || 0;
        state.losses = losses || 0;
      }
      updateTopbar();
      syncFriendsDockVisibility();
      if (!isGuest) fetchFriends();
    });

    s.on('avatar_updated', ({ avatar }) => {
      state.avatar = avatar || null;
      updateTopbar();
      renderAvatarElement($('#battle-self-avatar'), state.avatar, state.username);
    });

    s.on('username_updated', ({ username }) => {
      if (!username) return;
      state.username = username;
      localStorage.setItem('bs_username', username);
      updateTopbar();
      if (state.privateRoom && state.privateRoom.self) {
        state.privateRoom.self.username = username;
        renderPrivateRoom();
      }
    });

    s.on('queue_joined', () => {
      $('#lobby-idle').hidden = true;
      $('#lobby-searching').hidden = false;
    });

    s.on('room_created', ({ code }) => {
      state.pendingRoomCode = code;
      state.invitedFriendIds.clear();
    });

    s.on('room_state', (roomData) => {
      state.privateRoom = roomData;
      state.pendingRoomCode = roomData.code;
      if (roomData.opponent) {
        closeInviteModal();
        state.invitedFriendIds.clear();
      }
      $('#lobby-idle').hidden = false;
      $('#lobby-searching').hidden = true;
      renderPrivateRoom();
      renderFriendsPanel();
      showScreen('screen-room');
    });

    s.on('room_closed', ({ message }) => {
      state.privateRoom = null;
      state.pendingRoomCode = null;
      state.invitedFriendIds.clear();
      closeInviteModal();
      renderFriendsPanel();
      toast(message || 'Phòng đã được đóng.');
      resetToLobby();
    });

    s.on('room_notice', ({ message }) => {
      if (message) toast(message);
    });

    s.on('invite_sent', ({ friendId }) => {
      state.invitedFriendIds.add(friendId);
      toast('Đã gửi lời mời vào phòng!');
      renderFriendsPanel();
      if (!$('#invite-modal').hidden) renderInviteModal();
    });

    s.on('room_invite_received', (invite) => {
      showIncomingRoomInvite(invite);
    });

    s.on('friends_updated', () => {
      fetchFriends();
    });

    s.on('friend_request_received', ({ fromUsername }) => {
      toast(`${fromUsername} vừa gửi lời mời kết bạn!`);
      fetchFriends();
    });

    s.on('friend_accepted', ({ username }) => {
      toast(`${username} đã chấp nhận lời mời kết bạn!`);
      fetchFriends();
    });

    s.on('friend_presence', ({ userId, presence, online }) => {
      const friend = state.friends.find((f) => f.id === userId);
      if (friend) {
        friend.presence = presence;
        friend.online = online;
        sortFriendsInPlace();
        renderFriendsPanel();
        if (!$('#invite-modal').hidden) renderInviteModal();
      }
    });

    s.on('matched', ({ roomId, ships, opponent, opponentAvatar }) => {
      state.roomId = roomId;
      state.pendingRoomCode = null;
      state.privateRoom = null;
      state.opponentAvatar = opponentAvatar || null;
      state.invitedFriendIds.clear();
      closeInviteModal();
      renderFriendsPanel();
      state.shipsToPlace = ships;
      state.placedShips = {};
      state.placementHistory = [];
      state.selectedShip = null;
      $('#placement-opponent-name').textContent = opponent;
      renderAvatarElement($('#placement-opponent-avatar'), state.opponentAvatar, opponent);
      $('#placement-waiting').hidden = true;
      $('#placement-error').textContent = '';
      buildPlacementScreen();
      showScreen('screen-placement');
    });

    s.on('placement_ok', () => {
      $('#placement-waiting').hidden = false;
      $('#btn-confirm-place').disabled = true;
    });

    s.on('error_msg', ({ message }) => {
      $('#placement-error').textContent = message;
      toast(message);
    });

    s.on('game_start', ({ yourTurn, opponent, opponentAvatar }) => {
      state.myTurn = yourTurn;
      if (opponentAvatar !== undefined) state.opponentAvatar = opponentAvatar || null;
      $('#battle-opponent-name').textContent = opponent;
      renderAvatarElement($('#battle-self-avatar'), state.avatar, state.username);
      renderAvatarElement($('#battle-opponent-avatar'), state.opponentAvatar, opponent);
      buildBattleScreen();
      setTurnIndicator();
      showScreen('screen-battle');
      showTurnBanner(
        yourTurn ? 'LƯỢT CỦA BẠN' : 'LƯỢT ĐỐI THỦ',
        yourTurn ? 'Click vào vùng biển địch để tấn công' : `${opponent} đang chuẩn bị tấn công...`,
        yourTurn ? 'blue' : 'orange'
      );
    });

    s.on('fire_result', (result) => handleFireResult(result));

    s.on('opponent_left', () => {
      toast('Đối thủ đã rời trận. Bạn được xem là người thắng.');
      resetToLobby();
    });

    s.on('connect_error', () => {
      toast('Không thể kết nối máy chủ trò chơi.');
    });
  }

  // ---------------- Lobby & Private Room ----------------
  $('#btn-find-match').addEventListener('click', () => {
    state.socket.emit('join_queue');
  });

  $('#btn-play-ai').addEventListener('click', () => {
    state.socket.emit('play_vs_ai');
  });

  $('#btn-cancel-queue').addEventListener('click', () => {
    state.socket.emit('leave_queue');
    $('#lobby-idle').hidden = false;
    $('#lobby-searching').hidden = true;
  });

  $('#btn-create-room').addEventListener('click', () => {
    state.socket.emit('create_room');
  });

  $('#btn-start-room').addEventListener('click', () => {
    state.socket.emit('start_private_room');
  });

  $('#btn-kick-guest').addEventListener('click', () => {
    state.socket.emit('kick_guest');
  });

  $('#btn-cancel-room').addEventListener('click', () => {
    if (state.privateRoom && !state.privateRoom.isHost) {
      state.socket.emit('leave_private_room');
    } else {
      state.socket.emit('cancel_room');
    }
    state.privateRoom = null;
    state.pendingRoomCode = null;
    state.invitedFriendIds.clear();
    closeInviteModal();
    renderFriendsPanel();
    resetToLobby();
  });

  $('#btn-join-room').addEventListener('click', () => {
    const code = $('#join-room-code').value.trim();
    if (!code) return;
    state.socket.emit('join_room', { code });
  });

  $('#join-room-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-join-room').click();
  });

  function resetToLobby() {
    state.roomId = null;
    state.pendingRoomCode = null;
    state.privateRoom = null;
    state.invitedFriendIds.clear();
    closeInviteModal();
    $('#lobby-idle').hidden = false;
    $('#lobby-searching').hidden = true;
    $('#join-room-code').value = '';
    renderFriendsPanel();
    refreshMyStats();
    showScreen('screen-lobby');
  }

  // ---------------- Placement screen ----------------
  const touchDrag = {
    active: false,
    identifier: null,
    x: null,
    y: null,
    rawX: null,
    rawY: null,
    lastTouchTime: 0,
  };

  function resetTouchDrag() {
    touchDrag.active = false;
    touchDrag.identifier = null;
    touchDrag.x = null;
    touchDrag.y = null;
    touchDrag.rawX = null;
    touchDrag.rawY = null;
  }

  function isSyntheticAfterTouch() {
    return Date.now() - touchDrag.lastTouchTime < 500;
  }

  function gridCoordFromPoint(grid, clientX, clientY) {
    const rect = grid.getBoundingClientRect();
    const styles = getComputedStyle(grid);
    const borderLeft = parseFloat(styles.borderLeftWidth) || 0;
    const borderRight = parseFloat(styles.borderRightWidth) || 0;
    const borderTop = parseFloat(styles.borderTopWidth) || 0;
    const borderBottom = parseFloat(styles.borderBottomWidth) || 0;
    const padLeft = parseFloat(styles.paddingLeft) || 0;
    const padRight = parseFloat(styles.paddingRight) || 0;
    const padTop = parseFloat(styles.paddingTop) || 0;
    const padBottom = parseFloat(styles.paddingBottom) || 0;

    const innerW = rect.width - borderLeft - borderRight - padLeft - padRight;
    const innerH = rect.height - borderTop - borderBottom - padTop - padBottom;
    if (innerW <= 0 || innerH <= 0) return null;

    const relX = clientX - rect.left - borderLeft - padLeft;
    const relY = clientY - rect.top - borderTop - padTop;
    if (relX < 0 || relY < 0 || relX >= innerW || relY >= innerH) return null;

    return {
      x: Math.min(BOARD_SIZE - 1, Math.floor((relX / innerW) * BOARD_SIZE)),
      y: Math.min(BOARD_SIZE - 1, Math.floor((relY / innerH) * BOARD_SIZE)),
    };
  }

  function clampShipOrigin(x, y, size, orientation) {
    const maxX = orientation === 'h' ? BOARD_SIZE - size : BOARD_SIZE - 1;
    const maxY = orientation === 'v' ? BOARD_SIZE - size : BOARD_SIZE - 1;
    return {
      x: Math.max(0, Math.min(x, maxX)),
      y: Math.max(0, Math.min(y, maxY)),
    };
  }

  function updateTouchPreview(grid, clientX, clientY, force = false) {
    if (!state.selectedShip) return;
    const raw = gridCoordFromPoint(grid, clientX, clientY);
    if (!raw) {
      if (touchDrag.x !== null || touchDrag.y !== null) {
        touchDrag.x = null;
        touchDrag.y = null;
        touchDrag.rawX = null;
        touchDrag.rawY = null;
        clearPreview();
      }
      return;
    }

    const pos = clampShipOrigin(raw.x, raw.y, shipSize(state.selectedShip), state.orientation);
    touchDrag.rawX = raw.x;
    touchDrag.rawY = raw.y;
    if (force || pos.x !== touchDrag.x || pos.y !== touchDrag.y) {
      touchDrag.x = pos.x;
      touchDrag.y = pos.y;
      previewPlacement(pos.x, pos.y);
    }
  }

  function initPlacementTouchEvents() {
    const grid = $('#grid-place');
    if (!grid || grid.dataset.touchBound) return;
    grid.dataset.touchBound = 'true';

    grid.addEventListener('touchstart', (e) => {
      if (!state.selectedShip) return;
      if (touchDrag.active) return;
      const touch = e.changedTouches[0];
      if (!touch) return;
      e.preventDefault();
      touchDrag.lastTouchTime = Date.now();
      touchDrag.active = true;
      touchDrag.identifier = touch.identifier;
      touchDrag.x = null;
      touchDrag.y = null;
      touchDrag.rawX = null;
      touchDrag.rawY = null;
      updateTouchPreview(grid, touch.clientX, touch.clientY, true);
    }, { passive: false });

    grid.addEventListener('touchmove', (e) => {
      if (!touchDrag.active || !state.selectedShip) return;
      const touch = Array.from(e.touches).find((t) => t.identifier === touchDrag.identifier);
      if (!touch) return;
      e.preventDefault();
      touchDrag.lastTouchTime = Date.now();
      updateTouchPreview(grid, touch.clientX, touch.clientY);
    }, { passive: false });

    grid.addEventListener('touchend', (e) => {
      if (!touchDrag.active) return;
      const touch = Array.from(e.changedTouches).find((t) => t.identifier === touchDrag.identifier);
      if (!touch) return;
      e.preventDefault();
      touchDrag.lastTouchTime = Date.now();
      const { x, y } = touchDrag;
      resetTouchDrag();
      if (x !== null && y !== null) {
        const placed = attemptPlace(x, y, { skipPreview: true });
        if (!placed) clearPreview();
      } else {
        clearPreview();
      }
    }, { passive: false });

    grid.addEventListener('touchcancel', () => {
      if (!touchDrag.active) return;
      touchDrag.lastTouchTime = Date.now();
      resetTouchDrag();
      clearPreview();
    });
  }

  function buildPlacementScreen() {
    resetTouchDrag();
    initPlacementTouchEvents();

    // Ship tray
    const tray = $('#ship-tray');
    tray.innerHTML = '';
    state.shipsToPlace.forEach((ship) => {
      const item = document.createElement('div');
      item.className = 'ship-tray-item';
      item.dataset.name = ship.name;
      item.innerHTML =
        `<span class="ship-tray-name">${shipLabel(ship.name)} <em>(${ship.size})</em></span>` +
        shipThumb(ship.name, ship.size);
      item.addEventListener('click', () => selectShip(ship.name));
      tray.appendChild(item);
    });

    // Labels
    buildAxisLabels('place-labels-x', 'place-labels-y');

    // Grid
    const grid = $('#grid-place');
    grid.innerHTML = '';
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.x = x;
        cell.dataset.y = y;
        cell.addEventListener('mouseenter', () => {
          if (isSyntheticAfterTouch()) return;
          previewPlacement(x, y);
        });
        cell.addEventListener('mouseleave', () => {
          if (isSyntheticAfterTouch()) return;
          clearPreview();
        });
        cell.addEventListener('click', () => {
          if (isSyntheticAfterTouch()) return;
          attemptPlace(x, y);
        });
        grid.appendChild(cell);
      }
    }

    $('#btn-confirm-place').disabled = true;
    $('#placement-waiting').hidden = true;
    selectShip(state.shipsToPlace[0].name);
  }

  function shipLabel(name) {
    const map = {
      Carrier: 'Tàu sân bay',
      Battleship: 'Thiết giáp hạm',
      Cruiser: 'Tuần dương hạm',
      Submarine: 'Tàu ngầm',
      Destroyer: 'Khu trục hạm',
    };
    return map[name] || name;
  }

  function selectShip(name) {
    if (state.placedShips[name]) return; // already placed, pick another
    state.selectedShip = name;
    $$('.ship-tray-item').forEach((el) => {
      el.classList.toggle('selected', el.dataset.name === name);
    });
  }

  function shipSize(name) {
    return state.shipsToPlace.find((s) => s.name === name).size;
  }

  function computeCells(x, y, size, orientation) {
    const cells = [];
    for (let i = 0; i < size; i++) {
      cells.push(orientation === 'h' ? [x + i, y] : [x, y + i]);
    }
    return cells;
  }

  function cellsValid(cells, ignoreShipName) {
    const occupied = new Set();
    Object.entries(state.placedShips).forEach(([name, ship]) => {
      if (name === ignoreShipName) return;
      ship.cells.forEach(([cx, cy]) => occupied.add(`${cx},${cy}`));
    });
    return cells.every(([cx, cy]) => {
      if (cx < 0 || cx >= BOARD_SIZE || cy < 0 || cy >= BOARD_SIZE) return false;
      if (occupied.has(`${cx},${cy}`)) return false;
      return true;
    });
  }

  function previewPlacement(x, y) {
    if (!state.selectedShip) return;
    clearPreview();
    const size = shipSize(state.selectedShip);
    const cells = computeCells(x, y, size, state.orientation);
    const valid = cellsValid(cells, state.selectedShip);
    cells.forEach(([cx, cy]) => {
      if (cx < 0 || cx >= BOARD_SIZE || cy < 0 || cy >= BOARD_SIZE) return;
      const cell = gridCell('grid-place', cx, cy);
      if (cell) cell.classList.add(valid ? 'ship-preview' : 'ship-preview-invalid');
    });

    // Bóng mờ của con tàu đang cầm, chỉ vẽ khi cả thân tàu còn nằm trong bàn
    const inside = cells.every(
      ([cx, cy]) => cx >= 0 && cx < BOARD_SIZE && cy >= 0 && cy < BOARD_SIZE
    );
    if (!inside) return;
    const grid = $('#grid-place');
    if (!grid) return;
    makeShipVisual(
      grid,
      state.selectedShip,
      cells,
      valid ? 'ghost' : 'ghost invalid'
    );
  }

  function clearPreview() {
    $$('#grid-place .cell').forEach((c) => {
      c.classList.remove('ship-preview', 'ship-preview-invalid');
    });
    clearShipVisuals('grid-place', '.ship-visual.ghost');
  }

  function attemptPlace(x, y, { skipPreview = false } = {}) {
    if (!state.selectedShip) return false;
    const size = shipSize(state.selectedShip);
    const cells = computeCells(x, y, size, state.orientation);
    if (!cellsValid(cells, state.selectedShip)) return false;

    const placedName = state.selectedShip;
    state.placedShips[placedName] = { cells };
    state.placementHistory.push(placedName);
    renderPlacedShips();

    const trayItem = document.querySelector(`.ship-tray-item[data-name="${placedName}"]`);
    if (trayItem) trayItem.classList.add('placed');

    const next = state.shipsToPlace.find((s) => !state.placedShips[s.name]);
    state.selectedShip = next ? next.name : null;
    if (state.selectedShip) selectShip(state.selectedShip);
    else $$('.ship-tray-item').forEach((el) => el.classList.remove('selected'));

    $('#btn-confirm-place').disabled = Object.keys(state.placedShips).length !== state.shipsToPlace.length;
    if (!skipPreview && state.selectedShip) previewPlacement(x, y);
    return true;
  }

  function renderPlacedShips() {
    $$('#grid-place .cell').forEach((c) => clearShipClasses(c));
    clearPreview();
    clearShipVisuals('grid-place');
    Object.entries(state.placedShips).forEach(([name, ship]) => {
      ship.cells.forEach(([x, y]) => {
        const cell = gridCell('grid-place', x, y);
        if (cell) applyShipClasses(cell, name, ship.cells, x, y);
      });
      // Hình vẽ con tàu nằm đè lên các ô đã chọn
      addShipVisual('grid-place', name, ship.cells, false);
    });
  }

  // Works out whether a ship cell is the bow, stern, or a middle segment so
  // it can be drawn as a connected capsule shape instead of a plain square.
  function shipSegmentInfo(cells, x, y) {
    const horizontal = cells.every((c) => c[1] === cells[0][1]);
    const sorted = horizontal
      ? [...cells].sort((a, b) => a[0] - b[0])
      : [...cells].sort((a, b) => a[1] - b[1]);
    const idx = sorted.findIndex((c) => c[0] === x && c[1] === y);
    let posClass = 'ship-mid';
    if (idx === 0) posClass = 'ship-start';
    else if (idx === sorted.length - 1) posClass = 'ship-end';
    return { orientationClass: horizontal ? 'ship-h' : 'ship-v', posClass };
  }

  function applyShipClasses(cell, shipName, cells, x, y) {
    const { orientationClass, posClass } = shipSegmentInfo(cells, x, y);
    cell.classList.add('ship', orientationClass, posClass);
    cell.dataset.ship = shipName;
  }

  function clearShipClasses(cell) {
    cell.classList.remove('ship', 'ship-h', 'ship-v', 'ship-start', 'ship-mid', 'ship-end');
    delete cell.dataset.ship;
  }

  $('#btn-rotate').addEventListener('click', () => {
    state.orientation = state.orientation === 'h' ? 'v' : 'h';
    if (touchDrag.active && touchDrag.rawX !== null && state.selectedShip) {
      const pos = clampShipOrigin(touchDrag.rawX, touchDrag.rawY, shipSize(state.selectedShip), state.orientation);
      touchDrag.x = pos.x;
      touchDrag.y = pos.y;
      previewPlacement(pos.x, pos.y);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'r') return;
    if (!$('#screen-placement').classList.contains('active')) return;
    if (!state.selectedShip) return;
    state.orientation = state.orientation === 'h' ? 'v' : 'h';
    const hovered = document.querySelector('#grid-place .cell:hover');
    if (hovered) previewPlacement(Number(hovered.dataset.x), Number(hovered.dataset.y));
  });

  $('#btn-reset-place').addEventListener('click', () => {
    resetTouchDrag();
    const lastShipName = state.placementHistory.pop();
    if (!lastShipName) return;
    delete state.placedShips[lastShipName];
    renderPlacedShips();
    const trayItem = document.querySelector(`.ship-tray-item[data-name="${lastShipName}"]`);
    if (trayItem) trayItem.classList.remove('placed');
    selectShip(lastShipName);
    $('#btn-confirm-place').disabled = Object.keys(state.placedShips).length !== state.shipsToPlace.length;
  });

  $('#btn-random-place').addEventListener('click', () => {
    resetTouchDrag();
    state.placedShips = {};
    state.placementHistory = [];
    for (const ship of state.shipsToPlace) {
      let placed = false;
      let attempts = 0;
      while (!placed && attempts < 500) {
        attempts++;
        const orientation = Math.random() < 0.5 ? 'h' : 'v';
        const x = Math.floor(Math.random() * BOARD_SIZE);
        const y = Math.floor(Math.random() * BOARD_SIZE);
        const cells = computeCells(x, y, ship.size, orientation);
        if (cellsValid(cells, ship.name)) {
          state.placedShips[ship.name] = { cells };
          state.placementHistory.push(ship.name);
          placed = true;
        }
      }
    }
    renderPlacedShips();
    $$('.ship-tray-item').forEach((el) => el.classList.add('placed'));
    $$('.ship-tray-item').forEach((el) => el.classList.remove('selected'));
    state.selectedShip = null;
    $('#btn-confirm-place').disabled = Object.keys(state.placedShips).length !== state.shipsToPlace.length;
  });

  $('#btn-confirm-place').addEventListener('click', () => {
    const ships = Object.entries(state.placedShips).map(([name, ship]) => ({ name, cells: ship.cells }));
    state.socket.emit('place_ships', { roomId: state.roomId, ships });
  });

  // ---------------- Battle screen ----------------
  function buildBattleScreen() {
    state.sunkOwn = new Set();
    state.sunkEnemy = new Set();
    state.revealedEnemyShips = [];
    buildAxisLabels('enemy-labels-x', 'enemy-labels-y');
    buildAxisLabels('own-labels-x', 'own-labels-y');
    buildAxisLabels('gameover-labels-x-enemy', 'gameover-labels-y-enemy');
    buildAxisLabels('gameover-labels-x-own', 'gameover-labels-y-own');

    const enemyGrid = $('#grid-enemy');
    enemyGrid.innerHTML = '';
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const cell = document.createElement('div');
        cell.className = 'cell targetable';
        cell.dataset.x = x;
        cell.dataset.y = y;
        cell.addEventListener('click', () => fireAt(x, y));
        enemyGrid.appendChild(cell);
      }
    }

    const ownGrid = $('#grid-own');
    ownGrid.innerHTML = '';
    const ownCellShipMap = new Map();
    Object.entries(state.placedShips).forEach(([name, ship]) => {
      ship.cells.forEach(([x, y]) => ownCellShipMap.set(`${x},${y}`, { name, cells: ship.cells }));
    });
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const cell = document.createElement('div');
        cell.className = 'cell disabled';
        const info = ownCellShipMap.get(`${x},${y}`);
        if (info) applyShipClasses(cell, info.name, info.cells, x, y);
        cell.dataset.x = x;
        cell.dataset.y = y;
        ownGrid.appendChild(cell);
      }
    }

    $('#battle-log').innerHTML = '';
    // Own ships use the same top-down SVG style as the Figma Make design.
    requestAnimationFrame(() => {
      Object.entries(state.placedShips).forEach(([name, ship]) => {
        addShipVisual('grid-own', name, ship.cells, false);
      });
    });
  }

  // Bàn "xem lại trận đấu" có cỡ ô riêng, nên không thể copy nguyên innerHTML
  // (hình tàu được đặt bằng pixel theo cỡ ô của bàn gốc sẽ lệch). Ở đây chỉ
  // chép lại các ô rồi vẽ lại hình tàu theo đúng cỡ ô của bàn đích.
  function buildReviewBoard(destId, srcId, ships, sunkNames) {
    const src = $(`#${srcId}`);
    const dest = $(`#${destId}`);
    if (!src || !dest) return;
    dest.innerHTML = '';
    src.querySelectorAll(':scope > .cell').forEach((cell) => {
      const copy = cell.cloneNode(true);
      copy.classList.add('disabled');
      dest.appendChild(copy);
    });
    ships.forEach((ship) => {
      addShipVisual(destId, ship.name, ship.cells, sunkNames && sunkNames.has(ship.name));
    });
  }

  function fireAt(x, y) {
    if (!state.myTurn) return;
    const cell = gridCell('grid-enemy', x, y);
    if (cell && (cell.classList.contains('hit') || cell.classList.contains('miss'))) return;
    state.socket.emit('fire', { roomId: state.roomId, x, y });
  }

  function clearHitMarkers(gridId, cells) {
    if (!Array.isArray(cells)) return;
    cells.forEach(([x, y]) => {
      const cell = gridCell(gridId, x, y);
      if (!cell) return;
      cell.classList.remove('hit', 'sunk');
      cell.dataset.sunk = 'true';
    });
  }

  function handleFireResult({ x, y, isHit, sunkShip, sunkShipCells, gameOver, firedBy, revealShips }) {
    const gridId = firedBy === 'you' ? 'grid-enemy' : 'grid-own';
    const cell = gridCell(gridId, x, y);
    if (cell) {
      cell.classList.remove('ship-preview');
      cell.classList.add(isHit ? 'hit' : 'miss');
      showShotEffect(gridId, x, y, isHit);
    }

    // When a ship is fully sunk, remove every persistent red hit marker from
    // that ship before revealing the Figma-style ship graphic.
    if (sunkShip) {
      const cells = Array.isArray(sunkShipCells)
        ? sunkShipCells
        : (firedBy === 'opponent' ? state.placedShips[sunkShip]?.cells : null);

      if (cells) {
        clearHitMarkers(gridId, cells);
        addShipVisual(gridId, sunkShip, cells, true);
        if (firedBy === 'you') state.sunkEnemy.add(sunkShip);
        else state.sunkOwn.add(sunkShip);
      }
    }

    logEntry({ x, y, isHit, sunkShip, firedBy });

    if (!gameOver) {
      if (!isHit) {
        // Turn passes to the opponent only on a miss.
        state.myTurn = firedBy !== 'you';
        // Delay the full-screen turn banner so the water-splash effect from
        // the miss has time to play out first, instead of being covered.
        setTimeout(() => {
          if (state.myTurn) {
            showTurnBanner('LƯỢT CỦA BẠN', 'Đến lượt bạn — chọn mục tiêu để khai hỏa', 'blue');
          } else {
            showTurnBanner('LƯỢT ĐỐI THỦ', 'Đối thủ đang tấn công hạm đội của bạn...', 'orange');
          }
        }, 400);
      } else if (firedBy === 'you') {
        // A hit earns another shot.
        state.myTurn = true;
        toast('Bắn trúng! Bắn tiếp.', 1600);
      }
      setTurnIndicator();
    } else {
      // Fully reveal what this player's opponent had — every ship, even
      // the ones never fired at — regardless of whether this player won.
      if (Array.isArray(revealShips)) {
        state.revealedEnemyShips = revealShips;
        revealShips.forEach((ship) => {
          // Only show a ship as "sunk" if this player actually hit every
          // one of its cells — otherwise it's simply being revealed intact.
          const fullySunkByMe = ship.cells.every(([sx, sy]) => {
            const c = gridCell('grid-enemy', sx, sy);
            return c && c.classList.contains('hit');
          });

          ship.cells.forEach(([sx, sy]) => {
            const enemyCell = gridCell('grid-enemy', sx, sy);
            if (enemyCell) applyShipClasses(enemyCell, ship.name, ship.cells, sx, sy);
          });
          if (fullySunkByMe) clearHitMarkers('grid-enemy', ship.cells);
          addShipVisual('grid-enemy', ship.name, ship.cells, fullySunkByMe);
        });
      }

      const youWon = firedBy === 'you';
      if (state.username) {
        if (youWon) state.wins++; else state.losses++;
        updateTopbar();
      }
      buildReviewBoard(
        'gameover-grid-enemy',
        'grid-enemy',
        (state.revealedEnemyShips || []).map((sp) => ({ name: sp.name, cells: sp.cells })),
        state.sunkEnemy
      );
      buildReviewBoard(
        'gameover-grid-own',
        'grid-own',
        Object.entries(state.placedShips).map(([name, sp]) => ({ name, cells: sp.cells })),
        state.sunkOwn
      );
      setTimeout(() => showGameOver(youWon), 900);
    }
  }

  // ================================================================
  //  HÌNH VẼ TÀU (dùng chung cho: khay chọn tàu, bàn bố trí, bàn trận)
  // ================================================================
  // Vẽ một chiến hạm nhìn từ trên xuống bên trong khung ngang w x h
  // (mũi tàu hướng sang phải). Mọi kích thước đều tính theo w/h nên
  // cùng một hàm dùng được cho hình nhỏ xíu trong khay lẫn hình lớn
  // trên bàn cờ.
  function shipSvgMarkup(shipName, len, w, h, opts = {}) {
    const p = shipPalette(shipName);
    const uid = `sh${Math.random().toString(36).slice(2, 8)}`;
    const k = h / 34;                       // hệ số nét vẽ theo cỡ ô
    const sw = (n) => Math.max(0.3, n * k).toFixed(2);
    const midY = h / 2;
    const half = h * 0.29;                  // nửa bề ngang thân tàu
    const stern = w * 0.03;
    const bow = w * 0.985;                  // mũi nhọn
    const taper = Math.min(h * 0.85, w * 0.42);
    const shoulder = bow - taper;           // nơi thân bắt đầu vuốt nhọn

    // ---------- thân tàu: đuôi bo tròn, mũi nhọn ----------
    const hull = `
      M ${stern} ${midY - half * 0.74}
      L ${shoulder} ${midY - half}
      Q ${bow - taper * 0.3} ${midY - half * 0.52} ${bow} ${midY}
      Q ${bow - taper * 0.3} ${midY + half * 0.52} ${shoulder} ${midY + half}
      L ${stern} ${midY + half * 0.74}
      Q ${stern - h * 0.075} ${midY} ${stern} ${midY - half * 0.74}
      Z`;

    // ---------- mặt boong sáng bên trong ----------
    const dIn = half * 0.58;
    const deck = `
      M ${stern + w * 0.015} ${midY - dIn * 0.8}
      L ${shoulder} ${midY - dIn}
      Q ${bow - taper * 0.45} ${midY - dIn * 0.5} ${bow - taper * 0.18} ${midY}
      Q ${bow - taper * 0.45} ${midY + dIn * 0.5} ${shoulder} ${midY + dIn}
      L ${stern + w * 0.015} ${midY + dIn * 0.8}
      Z`;

    // ---------- lan can: vạch nhỏ dọc hai mạn ----------
    const rails = [];
    const railN = Math.max(4, Math.round(len * 3.2));
    const railFrom = stern + w * 0.06;
    const railTo = shoulder;
    for (let i = 0; i < railN; i++) {
      const rx = railFrom + (i * (railTo - railFrom)) / railN;
      rails.push(
        `<line x1="${rx}" y1="${midY - half * 0.9}" x2="${rx}" y2="${midY - half * 1.16}" stroke="${p.stripe}" stroke-width="${sw(0.9)}" opacity="0.85"/>` +
        `<line x1="${rx}" y1="${midY + half * 0.9}" x2="${rx}" y2="${midY + half * 1.16}" stroke="${p.stripe}" stroke-width="${sw(0.9)}" opacity="0.85"/>`
      );
    }

    // ---------- thượng tầng + ống khói + cột ----------
    const supX = w * 0.44;
    const supW = Math.min(w * 0.22, h * 0.9);
    const supH = h * 0.44;
    const funX = supX + supW * 0.72;

    const superstructure = `
      <rect x="${supX - supW / 2}" y="${midY - supH / 2}" width="${supW}" height="${supH}"
            rx="${h * 0.05}" fill="${p.deck}" stroke="${p.hull}" stroke-width="${sw(0.8)}"/>
      <rect x="${supX - supW / 2 + supW * 0.16}" y="${midY - supH / 2 + supH * 0.2}"
            width="${supW * 0.68}" height="${supH * 0.24}" rx="${h * 0.02}"
            fill="${p.window}" opacity="0.9"/>
      <rect x="${funX - h * 0.07}" y="${midY - h * 0.115}" width="${h * 0.14}" height="${h * 0.23}"
            rx="${h * 0.04}" fill="${p.hull}"/>
      <line x1="${supX - supW * 0.1}" y1="${midY - supH / 2}" x2="${supX - supW * 0.1}" y2="${midY - h * 0.44}"
            stroke="${p.hull}" stroke-width="${sw(1)}"/>
      <line x1="${supX - supW * 0.1 - h * 0.1}" y1="${midY - h * 0.33}"
            x2="${supX - supW * 0.1 + h * 0.1}" y2="${midY - h * 0.33}"
            stroke="${p.hull}" stroke-width="${sw(0.8)}"/>`;

    // ---------- tháp pháo: 1 khẩu phía đuôi, 1-2 khẩu phía mũi ----------
    const tr = h * 0.14;
    const gun = (tx, dir) => `
      <g>
        <rect x="${dir > 0 ? tx : tx - h * 0.3}" y="${midY - h * 0.03}"
              width="${h * 0.3}" height="${h * 0.06}" rx="${h * 0.03}" fill="${p.hull}"/>
        <circle cx="${tx}" cy="${midY}" r="${tr}" fill="${p.deck}" stroke="${p.hull}" stroke-width="${sw(0.9)}"/>
        <circle cx="${tx}" cy="${midY}" r="${tr * 0.42}" fill="${p.shadow}" opacity="0.55"/>
      </g>`;

    const guns = [gun(stern + Math.max(h * 0.3, w * 0.13), -1)];
    if (len >= 3) guns.push(gun(shoulder - h * 0.22, 1));
    if (len >= 5) guns.push(gun(shoulder - h * 0.75, 1));

    const showDetail = h >= 13;

    return `
<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"
     preserveAspectRatio="none"${opts.style ? ` style="${opts.style}"` : ''}>
  <defs>
    <linearGradient id="${uid}-h" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%"   stop-color="${p.stripe}"/>
      <stop offset="22%"  stop-color="${p.deck}"/>
      <stop offset="100%" stop-color="${p.shadow}"/>
    </linearGradient>
    <linearGradient id="${uid}-d" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%"   stop-color="${p.deck}"/>
      <stop offset="100%" stop-color="${p.hull}"/>
    </linearGradient>
  </defs>

  <path d="${hull}" fill="${p.shadow}" opacity="0.4" transform="translate(${1.2 * k},${2 * k})"/>
  <path d="${hull}" fill="url(#${uid}-h)" stroke="${p.hull}" stroke-width="${sw(1.1)}" stroke-linejoin="round"/>
  <path d="${deck}" fill="url(#${uid}-d)" opacity="0.9"/>
  ${showDetail ? rails.join('') : ''}
  ${showDetail ? guns.join('') : ''}
  ${showDetail ? superstructure : ''}
  <path d="${hull}" fill="none" stroke="${p.stripe}" stroke-width="${sw(0.7)}" opacity="0.45"/>
</svg>`;
  }

  // Hình tàu dùng trong khay chọn tàu (nhỏ, nằm ngang)
  function shipThumb(shipName, len) {
    const w = 14 + len * 18;
    const h = 22;
    return `<span class="ship-thumb">${shipSvgMarkup(shipName, len, w, h)}</span>`;
  }

  // Đo kích thước ô/khe/padding thật của một grid để đặt hình tàu cho khớp lưới
  function gridMetrics(grid) {
    const styles = getComputedStyle(grid);
    const cellSize = parseFloat(styles.getPropertyValue('--cell-size')) || 34;
    const rawGap = parseFloat(styles.getPropertyValue('--cell-gap'));
    const gap = Number.isFinite(rawGap) ? rawGap : 0;
    const rawPad = parseFloat(styles.paddingLeft);
    const pad = Number.isFinite(rawPad) ? rawPad : 0;
    return { cellSize, gap, pad };
  }

  // Tạo lớp phủ chứa hình tàu, trải đúng trên các ô mà tàu chiếm giữ.
  // Lớp phủ không nhận chuột nên bàn cờ vẫn bấm được bình thường.
  function makeShipVisual(grid, shipName, cells, extraClass) {
    const horizontal = cells.every(([, y]) => y === cells[0][1]);
    const minX = Math.min(...cells.map(([x]) => x));
    const minY = Math.min(...cells.map(([, y]) => y));
    const len = cells.length;
    const { cellSize, gap, pad } = gridMetrics(grid);

    const along = len * cellSize + (len - 1) * gap;
    const across = cellSize;

    const boxW = horizontal ? along : across;
    const boxH = horizontal ? across : along;

    // SVG luôn vẽ nằm ngang rồi xoay 90° nếu tàu đặt dọc
    const svgW = along;
    const svgH = across;

    const visual = document.createElement('div');
    visual.className = `ship-visual${extraClass ? ` ${extraClass}` : ''}`;
    visual.dataset.shipName = shipName;
    visual.style.left = `${pad + minX * (cellSize + gap)}px`;
    visual.style.top = `${pad + minY * (cellSize + gap)}px`;
    visual.style.width = `${boxW}px`;
    visual.style.height = `${boxH}px`;

    const transform = horizontal
      ? 'translate(-50%, -50%)'
      : 'translate(-50%, -50%) rotate(90deg)';

    visual.innerHTML = shipSvgMarkup(shipName, len, svgW, svgH, {
      style: `position:absolute; top:50%; left:50%; transform-origin:center center; transform:${transform};`,
    });

    grid.appendChild(visual);
    return visual;
  }

  function addShipVisual(gridId, shipName, cells, sunk) {
    if (!Array.isArray(cells) || !cells.length) return;
    const grid = $(`#${gridId}`);
    if (!grid) return;

    const old = grid.querySelector(`.ship-visual[data-ship-name="${shipName}"]`);
    if (old) old.remove();

    const visual = makeShipVisual(grid, shipName, cells, null);
    if (sunk) visual.classList.add('sunk');
  }

  function clearShipVisuals(gridId, selector = '.ship-visual') {
    const grid = $(`#${gridId}`);
    if (!grid) return;
    grid.querySelectorAll(selector).forEach((el) => el.remove());
  }

  function shipPalette(name) {
    const palettes = {
      // Xám chì như ảnh mẫu; mỗi tàu lệch sắc độ một chút để phân biệt
      Carrier:    { deck: '#78848c', hull: '#2b343a', stripe: '#cdd7dd', window: '#eef4f7', shadow: '#232c32' },
      Battleship: { deck: '#6f7a82', hull: '#283137', stripe: '#c5cfd6', window: '#e8eff3', shadow: '#1f272d' },
      Cruiser:    { deck: '#69767f', hull: '#242e35', stripe: '#bcc7cf', window: '#e3ecf1', shadow: '#1b242a' },
      Submarine:  { deck: '#5c6971', hull: '#1e272c', stripe: '#aab6bd', window: '#dbe5ea', shadow: '#151c21' },
      Destroyer:  { deck: '#737e86', hull: '#2d363c', stripe: '#c9d2d8', window: '#edf2f5', shadow: '#212a2f' },
    };
    return palettes[name] || palettes.Destroyer;
  }

  function logEntry({ x, y, isHit, sunkShip, firedBy }) {
    const log = $('#battle-log');
    const coord = `${COL_LABELS[x]}${ROW_LABELS[y]}`;
    const who = firedBy === 'you' ? 'Bạn' : 'Đối thủ';
    const div = document.createElement('div');
    if (sunkShip) {
      div.className = 'log-sunk';
      div.textContent = `${who} đánh chìm tàu ${shipLabel(sunkShip)} tại ${coord}!`;
    } else if (isHit) {
      div.className = 'log-hit';
      div.textContent = `${who} bắn trúng tại ${coord}.`;
    } else {
      div.className = 'log-miss';
      div.textContent = `${who} bắn trượt tại ${coord}.`;
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function setTurnIndicator() {
    const el = $('#turn-indicator');
    el.textContent = state.myTurn ? 'LƯỢT CỦA BẠN' : 'LƯỢT ĐỐI THỦ';
    el.classList.toggle('your-turn', state.myTurn);
    el.classList.toggle('their-turn', !state.myTurn);
  }

  function showGameOver(youWon) {
    $('#gameover-icon').textContent = youWon ? '🏆' : '💥';
    $('#gameover-title').textContent = youWon ? 'Chiến thắng!' : 'Thất bại';
    $('#gameover-sub').textContent = youWon
      ? 'Hạm đội của bạn đã đánh chìm toàn bộ đối thủ.'
      : 'Hạm đội của bạn đã bị đánh chìm hoàn toàn.';
    showScreen('screen-gameover');
  }

  $('#btn-play-again').addEventListener('click', () => {
    resetToLobby();
  });

  // ---------------- Grid helpers ----------------
  function gridCell(gridId, x, y) {
    return document.querySelector(`#${gridId} .cell[data-x="${x}"][data-y="${y}"]`);
  }

  function buildAxisLabels(xId, yId) {
    const xEl = $(`#${xId}`);
    const yEl = $(`#${yId}`);
    xEl.innerHTML = COL_LABELS.map((l) => `<span>${l}</span>`).join('');
    yEl.innerHTML = ROW_LABELS.map((l) => `<span>${l}</span>`).join('');
  }

  // ---------------- Boot ----------------
  function consumeOAuthHash() {
    const rawHash = (window.location.hash || '').replace(/^#/, '');
    if (!rawHash || (!rawHash.includes('oauth_token=') && !rawHash.includes('oauth_error='))) {
      return null;
    }
    const params = new URLSearchParams(rawHash);
    history.replaceState(null, '', window.location.pathname + window.location.search);
    return {
      token: params.get('oauth_token'),
      provider: params.get('oauth_provider'),
      linked: params.get('oauth_linked') === '1',
      fbSynced: Number(params.get('fb_synced') || 0),
      error: params.get('oauth_error'),
    };
  }

  (function boot() {
    loadOAuthProviders();

    const oauth = consumeOAuthHash();
    if (oauth && oauth.error) {
      $('#oauth-error').textContent = oauth.error;
      toast(oauth.error, 5000);
    }
    if (oauth && oauth.token) {
      state.token = oauth.token;
      localStorage.setItem('bs_token', oauth.token);
    }

    if (state.token) {
      if (state.username) updateTopbar();
      // Verify token still valid, then jump straight to lobby.
      fetch(`${apiBase()}/api/me`, { headers: { Authorization: `Bearer ${state.token}` } })
        .then((res) => (res.ok ? res.json() : Promise.reject()))
        .then((data) => {
          state.isGuest = false;
          state.username = data.username;
          state.avatar = data.avatar || null;
          state.hasGoogle = Boolean(data.hasGoogle);
          state.hasFacebook = Boolean(data.hasFacebook);
          state.wins = data.wins;
          state.losses = data.losses;
          localStorage.setItem('bs_username', data.username);
          updateTopbar();
          syncFriendsDockVisibility();
          fetchFriends();
          connectSocket();
          showScreen('screen-lobby');

          if (oauth && oauth.token) {
            const providerLabel = oauth.provider === 'facebook' ? 'Facebook' : 'Google';
            if (oauth.linked) {
              const extra = oauth.fbSynced > 0 ? ` Tự động kết bạn với ${oauth.fbSynced} bạn Facebook!` : '';
              toast(`Đã liên kết ${providerLabel} thành công!${extra}`, 4500);
            } else if (oauth.fbSynced > 0) {
              toast(`Đăng nhập ${providerLabel} thành công! Đã tự động kết bạn với ${oauth.fbSynced} bạn Facebook.`, 4500);
            } else {
              toast(`Đăng nhập bằng ${providerLabel} thành công!`);
            }
          }
        })
        .catch(() => {
          localStorage.removeItem('bs_token');
          localStorage.removeItem('bs_username');
          state.token = null;
          state.username = null;
          showScreen('screen-auth');
        });
    } else {
      showScreen('screen-auth');
    }
  })();
})();