(() => {
  const BOARD_SIZE = 10;
  const COL_LABELS = Array.from({ length: BOARD_SIZE }, (_, i) => String(i + 1));
  const ROW_LABELS = Array.from({ length: BOARD_SIZE }, (_, i) => String.fromCharCode(65 + i));

  const TACTICAL_TIPS = [
    'Đừng xếp tàu sát nhau. Một phát trúng có thể làm lộ cả cụm tàu của bạn.',
    'Bắn theo mô hình bàn cờ ca-rô giúp bạn phát hiện mọi tàu địch với ít phát bắn nhất.',
    'Khi bắn trúng một ô, hãy kiểm tra 4 hướng xung quanh để xác định hướng thân tàu.',
    'Khu trục hạm chỉ dài 2 ô — thường là mục tiêu khó phát hiện nhất ở cuối trận.',
    'Thay đổi cách xếp tàu qua từng ván để đối thủ không thể đoán trước chiến thuật của bạn.',
  ];

  const state = {
    token: localStorage.getItem('bs_token') || null,
    userId: null,
    username: localStorage.getItem('bs_username') || null,
    avatar: null,
    hasGoogle: false,
    oauthProviders: { google: null },
    opponentName: 'Máy (AI)',
    opponentAvatar: null,
    draftAvatar: null,
    isGuest: false,
    wins: 0,
    losses: 0,
    best2048: 0,
    best2048Tile: 0,
    caroWins: 0,
    caroLosses: 0,
    chessWins: 0,
    chessLosses: 0,
    chessDraws: 0,
    xiangqiWins: 0,
    xiangqiLosses: 0,
    xiangqiDraws: 0,
    ludoWins: 0,
    ludoLosses: 0,
    sudokuSummary: null,
    socket: null,
    roomId: null,
    lastMode: 'ai', // 'ai' | 'queue' | 'private'
    lastMatchId: null,
    lastMatchIsBot: false,
    rematchPending: false,
    incomingRematch: null,
    autoJoinRoomCode: null,
    pendingRoomCode: null,
    privateRoom: null, // { code, isHost, self, opponent }
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    invitedFriendIds: new Set(),
    shipsToPlace: [],
    placedShips: {}, // name -> { cells: [[x,y]...] }
    selectedShip: null,
    orientation: 'h', // 'h' | 'v'
    myTurn: false,
    sunkOwn: new Set(),
    sunkEnemy: new Set(),
    revealedEnemyShips: [],
    activeScreen: 'screen-auth',
    battleFeedTab: 'log',
    unreadChatCount: 0,
    battle: {
      shots: 0,
      hits: 0,
      history: [], // [{ turn, firedBy, x, y, isHit, sunkShip, sunkShipCells }]
    },
    replayTurn: 0,
  };

  let queueTimerInterval = null;
  let queueTipInterval = null;
  let queueStartedAt = 0;
  let turnTimerInterval = null;
  let chatSendCooldownUntil = 0;

  // ---------------- Utility ----------------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  function coordLabel(x, y) {
    return `${ROW_LABELS[y]}${COL_LABELS[x]}`;
  }

  function opponentShortName() {
    const name = String(state.opponentName || 'Đối thủ').trim();
    if (/^máy/i.test(name)) return 'MÁY';
    return name.length > 8 ? name.slice(0, 8) : name;
  }

  function syncTopbarForScreen(screenId) {
    const credit = $('#topbar-credit');
    const userBox = $('#topbar-user');
    const logoutBtn = $('#btn-logout');
    const matchup = $('#topbar-matchup');
    const navHubBtn = $('#btn-nav-hub');

    if (screenId === 'screen-auth') {
      credit.hidden = false;
      userBox.hidden = true;
      matchup.hidden = true;
      if (navHubBtn) navHubBtn.hidden = true;
      return;
    }

    credit.hidden = true;
    if (screenId === 'screen-battle') {
      userBox.hidden = true;
      matchup.hidden = false;
      if (navHubBtn) navHubBtn.hidden = true;
      return;
    }

    matchup.hidden = true;
    userBox.hidden = !state.username;
    const showLogout = screenId === 'screen-hub' || screenId === 'screen-lobby' || screenId === 'screen-2048' || screenId === 'screen-caro' || screenId === 'screen-chess' || screenId === 'screen-xiangqi' || screenId === 'screen-sudoku' || screenId === 'screen-ludo';
    logoutBtn.hidden = !showLogout;
    if (navHubBtn) {
      navHubBtn.hidden = !(screenId === 'screen-lobby' || screenId === 'screen-2048' || screenId === 'screen-caro' || screenId === 'screen-chess' || screenId === 'screen-xiangqi' || screenId === 'screen-sudoku' || screenId === 'screen-ludo' || screenId === 'screen-gameover');
    }
  }

  function showScreen(id) {
    const prevScreen = state.activeScreen;
    state.activeScreen = id;
    $$('.screen').forEach((s) => s.classList.remove('active'));
    const target = $(`#${id}`);
    if (target) target.classList.add('active');
    try { window.scrollTo(0, 0); } catch {}
    syncTopbarForScreen(id);
    if (id !== 'screen-searching') stopQueueTimers();
    if (id !== 'screen-battle') {
      stopTurnCountdown();
      const stage = $('#battle-chat-stage');
      if (stage) stage.innerHTML = '';
    }
    if (window.Draken2048) {
      if (id === 'screen-2048') {
        window.Draken2048.onEnter();
      } else if (prevScreen === 'screen-2048') {
        window.Draken2048.onLeave();
      }
      if (id === 'screen-hub') {
        window.Draken2048.refreshLeaderboards();
      }
    }
    if (window.DrakenCaro) {
      if (id === 'screen-caro') {
        window.DrakenCaro.onEnter();
      } else if (prevScreen === 'screen-caro') {
        window.DrakenCaro.onLeave();
      }
    }
    if (window.DrakenChess) {
      if (id === 'screen-chess') {
        window.DrakenChess.onEnter();
      } else if (prevScreen === 'screen-chess') {
        window.DrakenChess.onLeave();
      }
    }
    if (window.DrakenXiangqi) {
      if (id === 'screen-xiangqi') {
        window.DrakenXiangqi.onEnter();
      } else if (prevScreen === 'screen-xiangqi') {
        window.DrakenXiangqi.onLeave();
      }
    }
    if (window.DrakenSudoku) {
      if (id === 'screen-sudoku') {
        window.DrakenSudoku.onEnter();
      } else if (prevScreen === 'screen-sudoku') {
        window.DrakenSudoku.onLeave();
      }
    }
    if (window.DrakenLudo) {
      if (id === 'screen-ludo') {
        window.DrakenLudo.onEnter();
      } else if (prevScreen === 'screen-ludo') {
        window.DrakenLudo.onLeave();
      }
    }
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

  // ---------------- Queue Timer & Rotating Tips ----------------
  function formatElapsed(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function startQueueTimers() {
    stopQueueTimers();
    queueStartedAt = Date.now();
    $('#queue-timer').textContent = '00:00';
    let tipIndex = 0;
    $('#tactical-tip-text').textContent = TACTICAL_TIPS[0];

    queueTimerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - queueStartedAt) / 1000);
      $('#queue-timer').textContent = formatElapsed(elapsed);
    }, 1000);

    queueTipInterval = setInterval(() => {
      tipIndex = (tipIndex + 1) % TACTICAL_TIPS.length;
      $('#tactical-tip-text').textContent = TACTICAL_TIPS[tipIndex];
    }, 8000);
  }

  function stopQueueTimers() {
    clearInterval(queueTimerInterval);
    clearInterval(queueTipInterval);
    queueTimerInterval = null;
    queueTipInterval = null;
  }

  // ---------------- 30s Turn Countdown Timer ----------------
  function stopTurnCountdown() {
    if (turnTimerInterval) {
      clearInterval(turnTimerInterval);
      turnTimerInterval = null;
    }
    const pill = $('#turn-timer-pill');
    const val = $('#turn-timer-val');
    const bar = $('#turn-timer-bar');
    if (pill) pill.classList.remove('is-warning', 'is-danger', 'is-idle');
    if (val) val.textContent = '30s';
    if (bar) bar.style.width = '100%';
  }

  function startTurnCountdown(deadline, durationMs = 30000) {
    stopTurnCountdown();
    const pill = $('#turn-timer-pill');
    const val = $('#turn-timer-val');
    const bar = $('#turn-timer-bar');
    if (!pill || !val || !bar) return;

    if (!deadline) {
      pill.classList.add('is-idle');
      val.textContent = '—';
      bar.style.width = '0%';
      return;
    }

    const total = Math.max(1000, Number(durationMs) || 30000);
    const tick = () => {
      const remaining = Math.max(0, deadline - Date.now());
      const secs = Math.ceil(remaining / 1000);
      const pct = Math.max(0, Math.min(100, (remaining / total) * 100));

      val.textContent = `${secs}s`;
      bar.style.width = `${pct}%`;
      pill.classList.remove('is-idle');
      pill.classList.toggle('is-danger', secs <= 5);
      pill.classList.toggle('is-warning', secs > 5 && secs <= 10);

      if (remaining <= 0) {
        clearInterval(turnTimerInterval);
        turnTimerInterval = null;
      }
    };

    tick();
    turnTimerInterval = setInterval(tick, 150);
  }

  // ---------------- Battle Text Chat (Full Vietnamese Unicode) ----------------
  function setBattleFeedTab(tab) {
    state.battleFeedTab = tab === 'chat' ? 'chat' : 'log';
    const isChat = state.battleFeedTab === 'chat';

    $('#tab-battle-log').classList.toggle('active', !isChat);
    $('#tab-battle-log').setAttribute('aria-selected', String(!isChat));
    $('#tab-battle-chat').classList.toggle('active', isChat);
    $('#tab-battle-chat').setAttribute('aria-selected', String(isChat));

    $('#battle-log').hidden = isChat;
    const chatBox = $('#battle-chat-messages');
    chatBox.hidden = !isChat;

    if (isChat) {
      state.unreadChatCount = 0;
      $('#chat-unread-badge').hidden = true;
      chatBox.scrollTop = chatBox.scrollHeight;
    }
  }

  $('#tab-battle-log').addEventListener('click', () => setBattleFeedTab('log'));
  $('#tab-battle-chat').addEventListener('click', () => setBattleFeedTab('chat'));

  function formatChatTime(ts) {
    const d = ts ? new Date(ts) : new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function appendBattleChatMessage({ from, username, text, ts }) {
    const box = $('#battle-chat-messages');
    if (!box || !text) return;

    const isYou = from === 'you';
    const row = document.createElement('div');
    row.className = `chat-msg-row${isYou ? ' is-you' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';
    const author = document.createElement('span');
    author.className = 'chat-msg-author';
    author.textContent = isYou ? 'Bạn' : (username || state.opponentName);
    const time = document.createElement('span');
    time.textContent = formatChatTime(ts);
    meta.append(author, time);

    const bubble = document.createElement('div');
    bubble.className = 'chat-msg-bubble';
    bubble.textContent = text;

    row.append(meta, bubble);
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;

    if (!isYou && state.battleFeedTab !== 'chat') {
      state.unreadChatCount++;
      const badge = $('#chat-unread-badge');
      badge.textContent = String(state.unreadChatCount);
      badge.hidden = false;
    }
  }

  function showBattleChatBubble({ from, username, avatar, text }) {
    const stage = $('#battle-chat-stage');
    if (!stage || !text) return;

    while (stage.children.length >= 2) {
      stage.firstElementChild.remove();
    }

    const isOpp = from !== 'you';
    const bubble = document.createElement('div');
    bubble.className = `qc-bubble${isOpp ? ' from-opponent' : ''}`;

    const av = createAvatarNode(avatar, username, 'avatar-xs');
    if (isOpp) av.classList.add('opponent');

    const who = document.createElement('span');
    who.className = 'qc-bubble-who';
    who.textContent = isOpp ? (username || state.opponentName) : 'BẠN';

    const msg = document.createElement('span');
    msg.className = 'qc-bubble-text';
    msg.textContent = text;

    bubble.append(av, who, msg);
    stage.appendChild(bubble);

    setTimeout(() => {
      if (bubble.parentNode) bubble.remove();
    }, 4500);
  }

  let chatComposing = false;
  const chatInputEl = $('#battle-chat-input');
  chatInputEl.addEventListener('compositionstart', () => { chatComposing = true; });
  chatInputEl.addEventListener('compositionend', () => { chatComposing = false; });

  $('#battle-chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (chatComposing) return;
    if (!state.socket || !state.roomId) return;

    const text = chatInputEl.value.normalize('NFC').trim();
    if (!text) return;

    const now = Date.now();
    if (now < chatSendCooldownUntil) return;
    chatSendCooldownUntil = now + 600;

    state.socket.emit('battle_chat', { roomId: state.roomId, text });
    chatInputEl.value = '';
    chatInputEl.focus();
  });

  // ---------------- Battle Effects ----------------
  let shotEffectId = 0;
  let turnBannerTimer = null;

  function showTurnBanner(title, sub, tone = 'teal') {
    const banner = $('#turn-banner');
    const titleEl = $('#turn-banner-title');
    const subEl = $('#turn-banner-sub');
    if (!banner) return;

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
    }, 1750);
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
      effect.innerHTML = `
        <span class="explosion-flash"></span>
        <span class="explosion-ring r1"></span>
        <span class="explosion-ring r2"></span>
        <span class="explosion-ring r3"></span>
        <span class="explosion-core"></span>
        <span class="explosion-hit-x">×</span>
      `;
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + Math.random() * 0.2;
        const d = 22 + Math.random() * 42;
        effect.appendChild(makeParticle('explosion-particle', {
          '--ex': `${Math.cos(a) * d}px`,
          '--ey': `${Math.sin(a) * d}px`,
          '--delay': `${Math.random() * 0.1}s`,
          '--dur': `${0.5 + Math.random() * 0.4}s`,
          '--size': `${3 + Math.random() * 7}px`,
        }));
      }
      for (let i = 0; i < 8; i++) {
        effect.appendChild(makeParticle('explosion-smoke', {
          '--sx': `${(i - 3.5) * 9}px`,
          '--delay': `${0.05 + i * 0.07}s`,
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
        const a = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
        const d = 15 + Math.random() * 30;
        effect.appendChild(makeParticle('splash-drop', {
          '--tx': `${Math.cos(a) * d}px`,
          '--ty': `${-(30 + Math.random() * 50)}px`,
          '--delay': `${Math.random() * 0.15}s`,
          '--dur': `${0.6 + Math.random() * 0.4}s`,
          '--size': `${2 + Math.random() * 5}px`,
          '--drop-color': colors[i % colors.length],
        }));
      }
    }

    grid.appendChild(effect);
    const duration = isHit ? 1450 : 1150;
    setTimeout(() => effect.remove(), duration);
  }

  // ---------------- Auth Screen ----------------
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
      if (!res.ok) {
        $('#login-error').textContent = data.error || 'Đăng nhập thất bại.';
        return;
      }
      onAuthSuccess(data);
    } catch {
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
      if (!res.ok) {
        $('#register-error').textContent = data.error || 'Tạo tài khoản thất bại.';
        return;
      }
      onAuthSuccess(data);
    } catch {
      $('#register-error').textContent = 'Không kết nối được máy chủ.';
    }
  });

  // ---------------- Social OAuth (Google) ----------------
  async function loadOAuthProviders() {
    try {
      const res = await fetch(`${apiBase()}/api/auth/providers`);
      if (!res.ok) return;
      const data = await res.json();
      state.oauthProviders = { google: Boolean(data.google) };
    } catch {}
  }

  function startOAuthLogin(provider, { link = false } = {}) {
    const errEl = $('#oauth-error');
    if (errEl) errEl.textContent = '';

    if (state.oauthProviders[provider] === false) {
      const msg =
        'Đăng nhập Google chưa được cấu hình trên máy chủ (cần thêm GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET).';
      if (errEl && !link) errEl.textContent = msg;
      toast(msg, 5000);
      return;
    }

    const url = new URL(`${apiBase()}/api/auth/${provider}`);
    if (link && state.token) url.searchParams.set('linkToken', state.token);
    window.location.href = url.toString();
  }

  $('#btn-login-google').addEventListener('click', () => startOAuthLogin('google'));

  $('#btn-guest').addEventListener('click', () => {
    state.token = null;
    state.userId = null;
    state.username = null;
    state.avatar = null;
    state.hasGoogle = false;
    state.opponentAvatar = null;
    state.isGuest = true;
    state.wins = 0;
    state.losses = 0;
    state.best2048 = 0;
    state.best2048Tile = 0;
    state.caroWins = 0;
    state.caroLosses = 0;
    state.chessWins = 0;
    state.chessLosses = 0;
    state.chessDraws = 0;
    state.xiangqiWins = 0;
    state.xiangqiLosses = 0;
    state.xiangqiDraws = 0;
    state.ludoWins = 0;
    state.ludoLosses = 0;
    state.sudokuSummary = null;
    state.friends = [];
    state.incomingRequests = [];
    state.outgoingRequests = [];
    syncFriendsCardVisibility();
    connectSocket();
    if (window.DrakenSudoku) window.DrakenSudoku.syncAccount();
    updateUserViews();
    const resumeLudo = !state.autoJoinRoomCode && window.DrakenLudo && window.DrakenLudo.hasPendingReconnect();
    const resumeXiangqi = !state.autoJoinRoomCode && !resumeLudo && window.DrakenXiangqi && window.DrakenXiangqi.hasPendingReconnect();
    showScreen(resumeLudo ? 'screen-ludo' : (resumeXiangqi ? 'screen-xiangqi' : 'screen-hub'));
  });

  $('#btn-logout').addEventListener('click', () => {
    localStorage.removeItem('bs_token');
    localStorage.removeItem('bs_username');
    if (window.DrakenLudo && window.DrakenLudo.clearReconnect) window.DrakenLudo.clearReconnect();
    if (window.DrakenXiangqi && window.DrakenXiangqi.clearReconnect) window.DrakenXiangqi.clearReconnect();
    if (state.socket) state.socket.disconnect();
    state.token = null;
    state.userId = null;
    state.username = null;
    state.avatar = null;
    state.hasGoogle = false;
    state.opponentAvatar = null;
    state.isGuest = false;
    state.wins = 0;
    state.losses = 0;
    state.best2048 = 0;
    state.best2048Tile = 0;
    state.caroWins = 0;
    state.caroLosses = 0;
    state.chessWins = 0;
    state.chessLosses = 0;
    state.chessDraws = 0;
    state.xiangqiWins = 0;
    state.xiangqiLosses = 0;
    state.xiangqiDraws = 0;
    state.ludoWins = 0;
    state.ludoLosses = 0;
    state.sudokuSummary = null;
    state.privateRoom = null;
    state.pendingRoomCode = null;
    state.friends = [];
    state.incomingRequests = [];
    state.outgoingRequests = [];
    state.invitedFriendIds.clear();
    closeInviteModal();
    closeAvatarModal();
    closeSurrenderModal();
    closeRematchModal();
    $('#room-invite-stack').innerHTML = '';
    if (window.Draken2048) window.Draken2048.syncAccount();
    if (window.DrakenSudoku) window.DrakenSudoku.syncAccount();
    showScreen('screen-auth');
  });

  function onAuthSuccess(data) {
    state.token = data.token;
    state.username = data.username;
    state.avatar = data.avatar || null;
    state.hasGoogle = Boolean(data.hasGoogle);
    state.isGuest = false;
    state.wins = data.wins || 0;
    state.losses = data.losses || 0;
    state.best2048 = data.best2048 || 0;
    state.best2048Tile = data.best2048Tile || 0;
    state.caroWins = data.caroWins || 0;
    state.caroLosses = data.caroLosses || 0;
    state.chessWins = data.chessWins || 0;
    state.chessLosses = data.chessLosses || 0;
    state.chessDraws = data.chessDraws || 0;
    state.xiangqiWins = data.xiangqiWins || 0;
    state.xiangqiLosses = data.xiangqiLosses || 0;
    state.xiangqiDraws = data.xiangqiDraws || 0;
    state.ludoWins = data.ludoWins || 0;
    state.ludoLosses = data.ludoLosses || 0;
    state.sudokuSummary = data.sudokuSummary || null;
    localStorage.setItem('bs_token', data.token);
    localStorage.setItem('bs_username', data.username);
    updateUserViews();
    syncFriendsCardVisibility();
    fetchFriends();
    connectSocket();
    if (window.Draken2048) window.Draken2048.syncAccount();
    if (window.DrakenSudoku) window.DrakenSudoku.syncAccount();
    showScreen(state.autoJoinRoomCode ? 'screen-lobby' : 'screen-hub');
  }

  function updateUserViews() {
    const name = state.username || 'Khách';
    const isGuest = state.isGuest || !state.token;
    const wins = state.wins || 0;
    const losses = state.losses || 0;
    const total = wins + losses;
    const winRate = total > 0 ? `${Math.round((wins / total) * 100)}%` : '—';
    const localBest2048 = window.Draken2048 ? window.Draken2048.getLocalBest() : 0;
    const localBestTile = window.Draken2048 ? window.Draken2048.getLocalBestTile() : 0;
    const best2048 = Math.max(state.best2048 || 0, localBest2048 || 0);
    const best2048Tile = Math.max(state.best2048Tile || 0, localBestTile || 0);
    const caroWins = state.caroWins || 0;
    const caroLosses = state.caroLosses || 0;
    const caroTotal = caroWins + caroLosses;
    const caroWinRate = caroTotal > 0 ? `${Math.round((caroWins / caroTotal) * 100)}%` : '—';
    const chessWins = state.chessWins || 0;
    const chessLosses = state.chessLosses || 0;
    const chessDraws = state.chessDraws || 0;
    const chessTotal = chessWins + chessLosses + chessDraws;
    const chessWinRate = chessTotal > 0 ? `${Math.round((chessWins / chessTotal) * 100)}%` : '—';
    const xiangqiWins = state.xiangqiWins || 0;
    const xiangqiLosses = state.xiangqiLosses || 0;
    const xiangqiDraws = state.xiangqiDraws || 0;
    const xiangqiTotal = xiangqiWins + xiangqiLosses + xiangqiDraws;
    const xiangqiWinRate = xiangqiTotal > 0 ? `${Math.round((xiangqiWins / xiangqiTotal) * 100)}%` : '—';
    const ludoWins = state.ludoWins || 0;
    const ludoLosses = state.ludoLosses || 0;
    const ludoTotal = ludoWins + ludoLosses;
    const ludoWinRate = ludoTotal > 0 ? `${Math.round((ludoWins / ludoTotal) * 100)}%` : '—';

    // Topbar user pill
    $('#user-name-display').textContent = name;
    $('#user-stats-display').textContent = isGuest
      ? 'Khách'
      : `${wins + caroWins + chessWins + xiangqiWins + ludoWins}T · ${best2048.toLocaleString('vi-VN')}đ · ${wins} Thắng HC · ${losses} Thua HC`;
    renderAvatarElement($('#topbar-avatar'), state.avatar, name);
    const pill = $('#btn-open-avatar');
    pill.title = isGuest ? 'Đăng nhập để đổi tên & ảnh đại diện' : 'Đổi tên & ảnh đại diện';

    // DrakenGame Hub views
    if ($('#hub-username')) $('#hub-username').textContent = name;
    if ($('#hub-profile-name')) $('#hub-profile-name').textContent = name;
    if ($('#hub-profile-avatar')) renderAvatarElement($('#hub-profile-avatar'), state.avatar, name);
    if ($('#hub-xiangqi-record')) $('#hub-xiangqi-record').textContent = `${xiangqiWins}T · ${xiangqiDraws}H · ${xiangqiLosses}B`;
    if ($('#hub-xiangqi-winrate')) $('#hub-xiangqi-winrate').textContent = xiangqiWinRate;
    if ($('#hub-chess-record')) $('#hub-chess-record').textContent = `${chessWins}T · ${chessDraws}H · ${chessLosses}B`;
    if ($('#hub-chess-winrate')) $('#hub-chess-winrate').textContent = chessWinRate;
    if ($('#hub-caro-record')) $('#hub-caro-record').textContent = `${caroWins}T · ${caroLosses}B`;
    if ($('#hub-caro-winrate')) $('#hub-caro-winrate').textContent = caroWinRate;
    if ($('#hub-2048-best')) $('#hub-2048-best').textContent = best2048.toLocaleString('vi-VN');
    if ($('#hub-2048-tile')) $('#hub-2048-tile').textContent = best2048Tile > 0 ? String(best2048Tile) : '—';
    if (window.DrakenSudoku) {
      const sdkHub = window.DrakenSudoku.getBestSummaryForHub();
      if ($('#hub-sudoku-solved')) $('#hub-sudoku-solved').textContent = String(sdkHub.totalSolved || 0);
      if ($('#hub-sudoku-best')) $('#hub-sudoku-best').textContent = window.DrakenSudoku.formatTime(sdkHub.fastestMs);
    }
    if ($('#hub-bs-record')) $('#hub-bs-record').textContent = `${wins}T · ${losses}B`;
    if ($('#hub-bs-winrate')) $('#hub-bs-winrate').textContent = winRate;
    if ($('#hub-ludo-record')) $('#hub-ludo-record').textContent = `${ludoWins}T · ${ludoLosses}B`;
    if ($('#hub-ludo-winrate')) $('#hub-ludo-winrate').textContent = ludoWinRate;
    if ($('#hub-stat-2048')) $('#hub-stat-2048').textContent = best2048.toLocaleString('vi-VN');
    if ($('#hub-stat-wins')) $('#hub-stat-wins').textContent = String(wins);
    if ($('#hub-stat-losses')) $('#hub-stat-losses').textContent = String(losses);
    const hubNote = $('#hub-profile-note');
    if (hubNote) {
      hubNote.textContent = isGuest
        ? 'Đang chơi với tư cách khách. Đăng nhập để lưu kỷ lục 2048 và chiến tích Hải Chiến.'
        : 'Tài khoản DrakenGame của bạn được đồng bộ cho mọi trò chơi.';
    }

    // Lobby greeting & Commander Profile card
    $('#lobby-username').textContent = name;
    $('#lobby-profile-name').textContent = name;
    renderAvatarElement($('#lobby-profile-avatar'), state.avatar, name);
    $('#stat-wins').textContent = String(wins);
    $('#stat-losses').textContent = String(losses);
    $('#stat-winrate').textContent = winRate;

    const noteEl = $('#profile-note');
    if (isGuest) {
      noteEl.textContent = 'Đang chơi với tư cách khách. Đăng nhập để lưu chiến tích lâu dài.';
    } else if (total === 0) {
      noteEl.textContent = 'Chưa có trận nào. Trận đầu tiên đang chờ bạn.';
    } else {
      noteEl.textContent = `Đã hoàn thành ${total} trận đối kháng trên hải đồ.`;
    }

    // Battle topbar self info
    $('#battle-self-name').textContent = name;
    renderAvatarElement($('#battle-self-avatar'), state.avatar, name);

    syncTopbarForScreen(state.activeScreen);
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
      state.wins = data.wins || 0;
      state.losses = data.losses || 0;
      state.best2048 = Math.max(state.best2048 || 0, data.best2048 || 0);
      state.best2048Tile = Math.max(state.best2048Tile || 0, data.best2048Tile || 0);
      state.caroWins = data.caroWins || 0;
      state.caroLosses = data.caroLosses || 0;
      state.chessWins = data.chessWins || 0;
      state.chessLosses = data.chessLosses || 0;
      state.chessDraws = data.chessDraws || 0;
      state.ludoWins = data.ludoWins || 0;
      state.ludoLosses = data.ludoLosses || 0;
      state.sudokuSummary = data.sudokuSummary || null;
      updateUserViews();
      if (window.Draken2048) window.Draken2048.syncAccount();
      if (window.DrakenCaro) window.DrakenCaro.updateMyRecordHeader();
      if (window.DrakenChess) window.DrakenChess.updateMyRecordHeader();
      if (window.DrakenSudoku) window.DrakenSudoku.syncAccount();
      if (window.DrakenLudo) window.DrakenLudo.updateMyRecordHeader();
    } catch {}
  }

  // ---------------- Avatar Helpers & Picker Modal ----------------
  const AVATAR_PRESETS = [
    { id: 'preset:captain', icon: '👨‍✈️', label: 'Thuyền trưởng', bg: 'linear-gradient(145deg, #2b6cb0, #1a365d)' },
    { id: 'preset:anchor',  icon: '⚓',   label: 'Mỏ neo',       bg: 'linear-gradient(145deg, #1b5e63, #0b2628)' },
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
    ['preset:bot', { id: 'preset:bot', icon: '🤖', label: 'Máy (AI)', bg: '#241712' }],
  ]);

  function avatarInitial(name) {
    const clean = String(name || '').trim();
    return clean ? clean[0].toUpperCase() : 'D';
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

          let dataUrl = canvas.toDataURL('image/webp', 0.85);
          if (!dataUrl.startsWith('data:image/webp')) {
            ctx.fillStyle = '#0c1724';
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

      updateUserViews();
      if (state.privateRoom && state.privateRoom.self) {
        renderPrivateRoom();
      }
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
  $('#btn-profile-edit').addEventListener('click', openAvatarModal);
  if ($('#btn-hub-profile-edit')) $('#btn-hub-profile-edit').addEventListener('click', openAvatarModal);

  // ---------------- DrakenGame Hub Navigation ----------------
  function navigateToHub() {
    if (state.activeScreen === 'screen-auth') return;
    if (
      state.activeScreen === 'screen-battle' ||
      state.activeScreen === 'screen-placement' ||
      state.activeScreen === 'screen-searching' ||
      state.activeScreen === 'screen-room' ||
      (state.activeScreen === 'screen-2048' && window.Draken2048 && window.Draken2048.isInActiveSoloMatch()) ||
      (state.activeScreen === 'screen-sudoku' && window.DrakenSudoku && window.DrakenSudoku.isInActiveSoloMatch()) ||
      (state.activeScreen === 'screen-ludo' && window.DrakenLudo && window.DrakenLudo.isInActiveMatch()) ||
      (state.activeScreen === 'screen-caro' && window.DrakenCaro && window.DrakenCaro.isInActiveMatch()) ||
      (state.activeScreen === 'screen-chess' && window.DrakenChess && window.DrakenChess.isInActiveMatch()) ||
      (state.activeScreen === 'screen-xiangqi' && window.DrakenXiangqi && window.DrakenXiangqi.isInActiveMatch())
    ) {
      toast('Hãy kết thúc hoặc rời phòng/trận đấu hiện tại trước khi quay về kho game.');
      return;
    }
    updateUserViews();
    showScreen('screen-hub');
  }

  if ($('#btn-brand-home')) $('#btn-brand-home').addEventListener('click', navigateToHub);
  if ($('#btn-nav-hub')) $('#btn-nav-hub').addEventListener('click', navigateToHub);
  if ($('#btn-open-sudoku')) {
    $('#btn-open-sudoku').addEventListener('click', () => {
      showScreen('screen-sudoku');
    });
  }
  if ($('#btn-open-chess')) {
    $('#btn-open-chess').addEventListener('click', () => {
      showScreen('screen-chess');
    });
  }
  if ($('#btn-open-xiangqi')) {
    $('#btn-open-xiangqi').addEventListener('click', () => {
      showScreen('screen-xiangqi');
    });
  }
  if ($('#btn-open-caro')) {
    $('#btn-open-caro').addEventListener('click', () => {
      showScreen('screen-caro');
    });
  }
  if ($('#btn-open-2048')) {
    $('#btn-open-2048').addEventListener('click', () => {
      showScreen('screen-2048');
    });
  }
  if ($('#btn-hub-lb-play')) {
    $('#btn-hub-lb-play').addEventListener('click', () => {
      showScreen('screen-2048');
    });
  }
  if ($('#btn-open-battleship')) {
    $('#btn-open-battleship').addEventListener('click', () => {
      showScreen('screen-lobby');
    });
  }
  if ($('#btn-open-ludo')) {
    $('#btn-open-ludo').addEventListener('click', () => {
      showScreen('screen-ludo');
    });
  }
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

  // ---------------- Friends & Social UI (Integrated in Lobby Sidebar) ----------------
  const PRESENCE_TEXT = {
    online: 'Trực tuyến',
    in_room: 'Đang trong phòng',
    in_game: 'Đang trong trận',
    offline: 'Ngoại tuyến',
  };

  function syncFriendsCardVisibility() {
    const guestNote = $('#friends-guest-note');
    const authBody = $('#friends-auth-body');
    const onlinePill = $('#friends-online-count');

    if (state.isGuest || !state.token) {
      guestNote.hidden = false;
      authBody.hidden = true;
      onlinePill.hidden = true;
      $('#friends-req-badge').hidden = true;
    } else {
      guestNote.hidden = true;
      authBody.hidden = false;
      onlinePill.hidden = false;
      renderFriendsCard();
    }
  }

  $('#btn-toggle-add-friend').addEventListener('click', () => {
    const drawer = $('#add-friend-drawer');
    const opening = drawer.hidden;
    drawer.hidden = !opening;
    if (opening) {
      setFriendFeedback('');
      setTimeout(() => $('#friend-username-input').focus(), 20);
    }
  });

  function setFriendFeedback(msg, tone = '') {
    const el = $('#friend-feedback');
    if (!el) return;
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
      renderFriendsCard();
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

  function renderFriendsCard() {
    const onlineCount = state.friends.filter((f) => f.online).length;
    $('#friends-online-num').textContent = String(onlineCount);

    const incomingCount = state.incomingRequests.length;
    const reqBadge = $('#friends-req-badge');
    reqBadge.textContent = String(incomingCount);
    reqBadge.hidden = incomingCount === 0;

    // Incoming requests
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
      sub.textContent = `${req.wins}T · ${req.losses}B`;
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

    // Outgoing requests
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
  function renderRoomCodeTiles(code) {
    const container = $('#room-code-display');
    const chars = String(code || '-----').padEnd(5, '-').slice(0, 5).split('');
    container.innerHTML = chars.map((ch) => `<span class="code-tile">${ch}</span>`).join('');
    $('#room-code-inline').textContent = code || '-----';
  }

  function renderPrivateRoom() {
    const room = state.privateRoom;
    if (!room) return;

    renderRoomCodeTiles(room.code);
    $('#room-self-name').textContent = room.self.username;
    const selfAvatarEl = $('#room-self-avatar');
    renderAvatarElement(selfAvatarEl, room.self.avatar, room.self.username);
    selfAvatarEl.classList.toggle('editable', !room.self.isGuest);
    selfAvatarEl.title = room.self.isGuest ? '' : 'Bấm để đổi ảnh đại diện';
    $('#room-self-stats').textContent = room.self.isGuest
      ? 'Tài khoản khách'
      : `${room.self.wins} thắng · ${room.self.losses} thua`;
    $('#room-self-role').textContent = room.isHost ? 'CHỦ PHÒNG · BẠN' : 'BẠN';

    const inviteSlot = $('#btn-slot-invite');
    const oppCard = $('#room-opponent-card');
    const btnStart = $('#btn-start-room');
    const btnCancel = $('#btn-cancel-room');
    const btnKick = $('#btn-kick-guest');
    const statusText = $('#room-status-text');
    const startIcon = $('#room-start-icon');

    if (room.opponent) {
      inviteSlot.hidden = true;
      oppCard.hidden = false;
      $('#room-opp-name').textContent = room.opponent.username;
      renderAvatarElement($('#room-opp-avatar'), room.opponent.avatar, room.opponent.username);
      $('#room-opp-stats').textContent = room.opponent.isGuest
        ? 'Tài khoản khách'
        : `${room.opponent.wins} thắng · ${room.opponent.losses} thua`;
      $('#room-opp-role').textContent = room.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG';
      btnKick.hidden = !room.isHost;
      $('#room-heading').textContent = 'SẴN SÀNG RA KHƠI';
      $('#room-subtitle').textContent = room.isHost
        ? 'Đối thủ đã lên tàu. Bấm "Bắt đầu trận đấu" để triển khai hạm đội.'
        : 'Bạn đã lên tàu. Hãy chờ chủ phòng bắt đầu trận đấu.';
      statusText.textContent = room.isHost
        ? 'Đã đủ 2 thuyền trưởng — sẵn sàng bắt đầu (2/2)'
        : 'Đang chờ chủ phòng bắt đầu trận đấu (2/2)';
    } else {
      inviteSlot.hidden = false;
      oppCard.hidden = true;
      btnKick.hidden = true;
      $('#room-heading').textContent = 'CHỜ ĐỐI THỦ LÊN TÀU';
      $('#room-subtitle').textContent = 'Gửi mã phòng cho bạn bè hoặc mời trực tiếp.';
      statusText.textContent = 'Cần đủ 2 thuyền trưởng để bắt đầu (1/2)';
    }

    if (room.isHost) {
      btnStart.hidden = false;
      btnStart.disabled = !room.opponent;
      btnCancel.textContent = 'Hủy phòng';
      if (startIcon) startIcon.style.display = room.opponent ? 'none' : '';
    } else {
      btnStart.hidden = true;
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

  function copyCurrentRoomLink() {
    const code = state.privateRoom && state.privateRoom.code;
    if (!code) return;
    const link = `${window.location.origin}/?room=${encodeURIComponent(code)}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(
        () => toast('Đã sao chép liên kết phòng!'),
        () => toast(`Liên kết phòng: ${link}`)
      );
    } else {
      toast(`Liên kết phòng: ${link}`);
    }
  }

  $('#room-code-display').addEventListener('click', copyCurrentRoomCode);
  $('#btn-copy-room-code').addEventListener('click', copyCurrentRoomCode);
  $('#btn-copy-room-link').addEventListener('click', copyCurrentRoomLink);
  $('#btn-invite-copy-code').addEventListener('click', copyCurrentRoomCode);

  function openInviteModal() {
    if (!state.privateRoom) return;
    $('#invite-modal-code').textContent = state.privateRoom.code;
    $('#invite-modal').hidden = false;
    if (state.token) fetchFriends();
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
      empty.textContent = 'Bạn chưa có bạn bè nào. Hãy thêm bạn bè ở phòng chờ hoặc gửi mã phòng cho họ!';
      empty.hidden = false;
      return;
    }

    if (onlineFriends.length === 0) {
      empty.textContent = 'Hiện chưa có bạn bè nào trực tuyến. Bạn có thể sao chép mã phòng gửi cho họ!';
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
    strongCode.className = 'text-orange';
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
      state.lastMode = 'private';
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

  // ---------------- Rematch Invite Modal (Center Screen) ----------------
  function setRematchButtonState(pending) {
    state.rematchPending = Boolean(pending);
    const btn = $('#btn-play-again');
    const lbl = $('#btn-play-again-label');
    if (btn) btn.disabled = state.rematchPending;
    if (lbl) lbl.textContent = state.rematchPending ? 'ĐANG CHỜ ĐỐI THỦ...' : 'CHƠI LẠI';
  }

  function openRematchModal(invite) {
    if (!invite || !invite.matchId) return;
    state.incomingRematch = invite;
    $('#rematch-from-name').textContent = invite.fromUsername || 'Đối thủ';
    renderAvatarElement($('#rematch-from-avatar'), invite.fromAvatar, invite.fromUsername);
    const statsEl = $('#rematch-from-stats');
    if (typeof invite.fromWins === 'number' && typeof invite.fromLosses === 'number') {
      statsEl.textContent = `${invite.fromWins} thắng · ${invite.fromLosses} thua`;
      statsEl.hidden = false;
    } else {
      statsEl.hidden = true;
    }
    $('#rematch-modal').hidden = false;
  }

  function closeRematchModal() {
    state.incomingRematch = null;
    const modal = $('#rematch-modal');
    if (modal) modal.hidden = true;
  }

  $('#btn-accept-rematch').addEventListener('click', () => {
    const invite = state.incomingRematch;
    if (!invite || !state.socket) {
      closeRematchModal();
      return;
    }
    state.socket.emit('respond_rematch', { matchId: invite.matchId, accept: true });
    closeRematchModal();
  });

  $('#btn-decline-rematch').addEventListener('click', () => {
    const invite = state.incomingRematch;
    if (invite && state.socket) {
      state.socket.emit('respond_rematch', { matchId: invite.matchId, accept: false });
    }
    closeRematchModal();
  });

  // ---------------- Surrender Modal (Shared across games) ----------------
  let pendingSurrenderCallback = null;
  const DEFAULT_SURRENDER_TITLE = 'Xác nhận đầu hàng';
  const DEFAULT_SURRENDER_DESC = 'Bạn sẽ nhận kết quả thua và trận đấu kết thúc ngay lập tức.';
  const DEFAULT_SURRENDER_CONFIRM = 'Đầu hàng';

  function openSurrenderConfirm({ title, desc, confirmLabel, onConfirm } = {}) {
    const modal = $('#surrender-modal');
    if (!modal) return;
    pendingSurrenderCallback = typeof onConfirm === 'function' ? onConfirm : null;
    const titleEl = $('#surrender-modal-title');
    const subEl = modal.querySelector('.modal-sub');
    const confirmEl = $('#btn-confirm-surrender');
    if (titleEl) titleEl.textContent = title || DEFAULT_SURRENDER_TITLE;
    if (subEl) subEl.textContent = desc || DEFAULT_SURRENDER_DESC;
    if (confirmEl) confirmEl.textContent = confirmLabel || DEFAULT_SURRENDER_CONFIRM;
    modal.hidden = false;
  }

  function openSurrenderModal() {
    if (!state.roomId) return;
    openSurrenderConfirm({
      title: DEFAULT_SURRENDER_TITLE,
      desc: DEFAULT_SURRENDER_DESC,
      confirmLabel: DEFAULT_SURRENDER_CONFIRM,
      onConfirm: () => {
        if (state.socket && state.roomId) {
          state.socket.emit('surrender', { roomId: state.roomId });
        }
      },
    });
  }

  function closeSurrenderModal() {
    const m = $('#surrender-modal');
    if (m) m.hidden = true;
    pendingSurrenderCallback = null;
  }

  $('#btn-surrender').addEventListener('click', openSurrenderModal);
  $('#btn-close-surrender-modal').addEventListener('click', closeSurrenderModal);
  $('#btn-cancel-surrender').addEventListener('click', closeSurrenderModal);
  $('#surrender-modal').addEventListener('click', (e) => {
    if (e.target === $('#surrender-modal')) closeSurrenderModal();
  });
  $('#btn-confirm-surrender').addEventListener('click', () => {
    const cb = pendingSurrenderCallback;
    closeSurrenderModal();
    if (cb) {
      cb();
    } else if (state.socket && state.roomId) {
      state.socket.emit('surrender', { roomId: state.roomId });
    }
  });

  // Ensure focused mobile inputs scroll cleanly above virtual keyboard
  document.addEventListener('focusin', (e) => {
    const target = e.target;
    if (!target || !target.matches || !target.matches('input:not([type="range"]):not([type="checkbox"]):not([type="radio"]), textarea')) return;
    if (window.innerWidth > 900 && !window.matchMedia('(pointer: coarse)').matches) return;
    setTimeout(() => {
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      } catch {}
    }, 240);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#avatar-modal').hidden) closeAvatarModal();
      if (!$('#invite-modal').hidden) closeInviteModal();
      if (!$('#surrender-modal').hidden) closeSurrenderModal();
    }
  });

  // ---------------- Socket Connection ----------------
  function connectSocket() {
    if (state.socket) state.socket.disconnect();
    state.socket = io({ auth: { token: state.token || undefined } });
    const s = state.socket;
    if (window.Draken2048) window.Draken2048.bindSocket(s);
    if (window.DrakenSudoku) window.DrakenSudoku.bindSocket(s);
    if (window.DrakenLudo) window.DrakenLudo.bindSocket(s);
    if (window.DrakenCaro) window.DrakenCaro.bindSocket(s);
    if (window.DrakenChess) window.DrakenChess.bindSocket(s);
    if (window.DrakenXiangqi) window.DrakenXiangqi.bindSocket(s);

    s.on('welcome', ({ id, username, avatar, wins, losses, best2048, best2048Tile, caroWins, caroLosses, chessWins, chessLosses, chessDraws, xiangqiWins, xiangqiLosses, xiangqiDraws, ludoWins, ludoLosses, isGuest }) => {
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
        state.best2048 = Math.max(state.best2048 || 0, best2048 || 0);
        state.best2048Tile = Math.max(state.best2048Tile || 0, best2048Tile || 0);
        state.caroWins = caroWins || 0;
        state.caroLosses = caroLosses || 0;
        state.chessWins = chessWins || 0;
        state.chessLosses = chessLosses || 0;
        state.chessDraws = chessDraws || 0;
        state.xiangqiWins = xiangqiWins || 0;
        state.xiangqiLosses = xiangqiLosses || 0;
        state.xiangqiDraws = xiangqiDraws || 0;
        state.ludoWins = ludoWins || 0;
        state.ludoLosses = ludoLosses || 0;
      }
      updateUserViews();
      if (window.Draken2048) window.Draken2048.syncAccount();
      if (window.DrakenCaro) window.DrakenCaro.updateMyRecordHeader();
      if (window.DrakenChess) window.DrakenChess.updateMyRecordHeader();
      if (window.DrakenXiangqi) window.DrakenXiangqi.updateMyRecordHeader();
      if (window.DrakenLudo) window.DrakenLudo.updateMyRecordHeader();
      syncFriendsCardVisibility();
      if (!isGuest) fetchFriends();

      if (state.autoJoinRoomCode) {
        const code = state.autoJoinRoomCode;
        state.autoJoinRoomCode = null;
        state.lastMode = 'private';
        s.emit('join_room', { code });
      }
    });

    s.on('avatar_updated', ({ avatar }) => {
      state.avatar = avatar || null;
      updateUserViews();
    });

    s.on('username_updated', ({ username }) => {
      if (!username) return;
      state.username = username;
      localStorage.setItem('bs_username', username);
      updateUserViews();
      if (state.privateRoom && state.privateRoom.self) {
        state.privateRoom.self.username = username;
        renderPrivateRoom();
      }
    });

    s.on('queue_joined', () => {
      state.lastMode = 'queue';
      startQueueTimers();
      showScreen('screen-searching');
    });

    s.on('room_created', ({ code }) => {
      state.pendingRoomCode = code;
      state.invitedFriendIds.clear();
    });

    s.on('room_state', (roomData) => {
      state.privateRoom = roomData;
      state.pendingRoomCode = roomData.code;
      state.lastMode = 'private';
      if (roomData.opponent) {
        closeInviteModal();
        state.invitedFriendIds.clear();
      }
      renderPrivateRoom();
      renderFriendsCard();
      showScreen('screen-room');
    });

    s.on('room_closed', ({ message }) => {
      state.privateRoom = null;
      state.pendingRoomCode = null;
      state.invitedFriendIds.clear();
      closeInviteModal();
      renderFriendsCard();
      toast(message || 'Phòng đã được đóng.');
      resetToLobby();
    });

    s.on('room_notice', ({ message }) => {
      if (message) toast(message);
    });

    s.on('invite_sent', ({ friendId }) => {
      state.invitedFriendIds.add(friendId);
      toast('Đã gửi lời mời vào phòng!');
      renderFriendsCard();
      if (!$('#invite-modal').hidden) renderInviteModal();
    });

    s.on('room_invite_received', (invite) => {
      showIncomingRoomInvite(invite);
    });

    s.on('friends_updated', () => fetchFriends());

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
        renderFriendsCard();
        if (!$('#invite-modal').hidden) renderInviteModal();
      }
    });

    s.on('matched', ({ roomId, ships, opponent, opponentAvatar }) => {
      stopQueueTimers();
      closeRematchModal();
      setRematchButtonState(false);
      state.roomId = roomId;
      state.lastMatchId = null;
      state.lastMatchIsBot = false;
      state.pendingRoomCode = null;
      state.privateRoom = null;
      state.opponentName = opponent || 'Đối thủ';
      state.opponentAvatar = opponentAvatar || null;
      state.invitedFriendIds.clear();
      closeInviteModal();
      renderFriendsCard();
      state.shipsToPlace = ships;
      state.placedShips = {};
      state.selectedShip = null;
      state.orientation = 'h';

      $('#placement-opponent-name').textContent = state.opponentName;
      renderAvatarElement($('#placement-opponent-avatar'), state.opponentAvatar, state.opponentName);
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

    s.on('game_start', ({ yourTurn, opponent, opponentAvatar, turnDeadline, turnDurationMs }) => {
      state.myTurn = yourTurn;
      state.opponentName = opponent || state.opponentName;
      if (opponentAvatar !== undefined) state.opponentAvatar = opponentAvatar || null;

      $('#battle-self-name').textContent = state.username || 'Bạn';
      $('#battle-opponent-name').textContent = state.opponentName;
      renderAvatarElement($('#battle-self-avatar'), state.avatar, state.username);
      renderAvatarElement($('#battle-opponent-avatar'), state.opponentAvatar, state.opponentName);

      buildBattleScreen();
      setTurnIndicator();
      showScreen('screen-battle');
      startTurnCountdown(turnDeadline, turnDurationMs);
      showTurnBanner(
        yourTurn ? 'LƯỢT CỦA BẠN' : 'LƯỢT ĐỐI THỦ',
        yourTurn ? 'Chọn một ô trên vùng biển địch để khai hỏa' : `${state.opponentName} đang ngắm bắn hạm đội của bạn...`,
        yourTurn ? 'teal' : 'orange'
      );
    });

    s.on('fire_result', (result) => handleFireResult(result));

    s.on('battle_chat', (payload) => {
      if (state.activeScreen === 'screen-battle') {
        appendBattleChatMessage(payload);
        showBattleChatBubble(payload);
      }
    });

    s.on('game_surrendered', ({ youWon, surrenderedBy, revealShips, matchId, isBot }) => {
      stopTurnCountdown();
      closeSurrenderModal();
      state.revealedEnemyShips = Array.isArray(revealShips) ? revealShips : [];
      state.lastMatchId = matchId || null;
      state.lastMatchIsBot = Boolean(isBot);
      if (state.username && !state.isGuest) {
        if (youWon) state.wins++;
        else state.losses++;
        updateUserViews();
      }
      state.roomId = null;
      const customSub = surrenderedBy === 'you'
        ? 'Bạn đã quyết định đầu hàng. Rút quân để tái tổ chức hạm đội.'
        : `${state.opponentName} đã đầu hàng! Chiến thắng thuộc về bạn.`;
      showGameOver(youWon, customSub);
    });

    s.on('rematch_sent', ({ opponent }) => {
      setRematchButtonState(true);
      toast(`Đã gửi lời mời chơi lại tới ${opponent || state.opponentName}!`);
    });

    s.on('rematch_invite', (invite) => {
      openRematchModal(invite);
    });

    s.on('rematch_declined', ({ byUsername }) => {
      setRematchButtonState(false);
      toast(`${byUsername || state.opponentName} đã từ chối lời mời chơi lại.`);
    });

    s.on('rematch_unavailable', ({ matchId, message }) => {
      setRematchButtonState(false);
      if (state.incomingRematch && state.incomingRematch.matchId === matchId) {
        closeRematchModal();
      }
      if (state.lastMatchId === matchId) {
        state.lastMatchId = null;
      }
      if (message) toast(message);
    });

    s.on('rematch_closed', ({ matchId }) => {
      if (!matchId || (state.incomingRematch && state.incomingRematch.matchId === matchId)) {
        closeRematchModal();
      }
    });

    s.on('opponent_left', () => {
      closeSurrenderModal();
      toast('Đối thủ đã rời trận. Bạn được xem là người thắng.');
      resetToLobby();
    });

    s.on('connect_error', () => {
      toast('Không thể kết nối máy chủ trò chơi.');
    });
  }

  // ---------------- Lobby & Private Room Actions ----------------
  $('#btn-find-match').addEventListener('click', () => {
    state.lastMode = 'queue';
    state.socket.emit('join_queue');
  });

  $('#btn-play-ai').addEventListener('click', () => {
    state.lastMode = 'ai';
    state.socket.emit('play_vs_ai');
  });

  $('#btn-cancel-queue').addEventListener('click', () => {
    state.socket.emit('leave_queue');
    stopQueueTimers();
    showScreen('screen-lobby');
  });

  $('#btn-create-room').addEventListener('click', () => {
    state.lastMode = 'private';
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
    renderFriendsCard();
    resetToLobby();
  });

  $('#btn-join-room').addEventListener('click', () => {
    const code = $('#join-room-code').value.trim().toUpperCase();
    if (!code) {
      toast('Vui lòng nhập mã phòng gồm 5 ký tự.');
      return;
    }
    state.lastMode = 'private';
    state.socket.emit('join_room', { code });
  });

  $('#join-room-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#btn-join-room').click();
  });

  function resetToLobby() {
    stopQueueTimers();
    closeInviteModal();
    closeSurrenderModal();
    state.roomId = null;
    state.pendingRoomCode = null;
    state.privateRoom = null;
    state.invitedFriendIds.clear();
    $('#join-room-code').value = '';
    renderFriendsCard();
    refreshMyStats();
    showScreen('screen-lobby');
  }

  // ---------------- Placement Screen (Page 5) ----------------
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

    const innerW = rect.width - borderLeft - borderRight;
    const innerH = rect.height - borderTop - borderBottom;
    if (innerW <= 0 || innerH <= 0) return null;

    const relX = clientX - rect.left - borderLeft;
    const relY = clientY - rect.top - borderTop;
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
      if (!state.selectedShip || touchDrag.active) return;
      const touch = e.changedTouches[0];
      if (!touch) return;
      e.preventDefault();
      touchDrag.lastTouchTime = Date.now();
      touchDrag.active = true;
      touchDrag.identifier = touch.identifier;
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

  function shipCoordSummary(cells) {
    if (!Array.isArray(cells) || !cells.length) return '';
    const horizontal = cells.every((c) => c[1] === cells[0][1]);
    const sorted = horizontal
      ? [...cells].sort((a, b) => a[0] - b[0])
      : [...cells].sort((a, b) => a[1] - b[1]);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    return `Đã đặt · ${coordLabel(first[0], first[1])}–${coordLabel(last[0], last[1])} · ${horizontal ? 'ngang' : 'dọc'}`;
  }

  function renderShipRoster() {
    const tray = $('#ship-tray');
    tray.innerHTML = '';
    const placedCount = Object.keys(state.placedShips).length;
    $('#placement-count').textContent = `${placedCount}/${state.shipsToPlace.length} đã đặt`;

    state.shipsToPlace.forEach((ship) => {
      const placed = state.placedShips[ship.name];
      const isSelected = state.selectedShip === ship.name;

      const item = document.createElement('div');
      item.className = 'ship-tray-item';
      if (isSelected) item.classList.add('selected');
      if (placed) item.classList.add('placed');
      else item.classList.add('unplaced');
      item.dataset.name = ship.name;

      const subText = placed
        ? shipCoordSummary(placed.cells)
        : 'Chưa đặt · bấm lên hải đồ để xếp';

      item.innerHTML = `
        <div class="ship-item-left">
          ${shipThumb(ship.name, ship.size)}
          <div class="ship-item-meta">
            <span class="ship-tray-name">${shipLabel(ship.name)} (${ship.size})</span>
            <span class="ship-tray-sub">${subText}</span>
          </div>
        </div>
        ${isSelected ? '<span class="ship-selected-pill">ĐANG CHỌN</span>' : ''}
      `;

      item.addEventListener('click', () => selectShip(ship.name));
      tray.appendChild(item);
    });

    $('#btn-confirm-place').disabled =
      placedCount !== state.shipsToPlace.length || !$('#placement-waiting').hidden;
  }

  function buildPlacementScreen() {
    resetTouchDrag();
    initPlacementTouchEvents();
    buildAxisLabels('place-labels-x', 'place-labels-y');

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
          onPlacementCellClick(x, y);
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
    state.selectedShip = name;
    const placed = state.placedShips[name];
    if (placed && placed.cells.length > 1) {
      const horizontal = placed.cells.every((c) => c[1] === placed.cells[0][1]);
      state.orientation = horizontal ? 'h' : 'v';
    }
    renderPlacedShips();
    renderShipRoster();
  }

  function findPlacedShipAt(x, y) {
    for (const [name, ship] of Object.entries(state.placedShips)) {
      if (ship.cells.some(([cx, cy]) => cx === x && cy === y)) return name;
    }
    return null;
  }

  function onPlacementCellClick(x, y) {
    if (!$('#placement-waiting').hidden) return;
    const clickedShip = findPlacedShipAt(x, y);
    // If clicking another placed ship and all ships are placed (or target cell overlaps another ship),
    // select that ship so the user can inspect/move/rotate it directly!
    if (clickedShip && clickedShip !== state.selectedShip) {
      const size = state.selectedShip ? shipSize(state.selectedShip) : 0;
      const attempt = state.selectedShip ? computeCells(x, y, size, state.orientation) : [];
      if (!state.selectedShip || !cellsValid(attempt, state.selectedShip)) {
        selectShip(clickedShip);
        return;
      }
    }
    attemptPlace(x, y);
  }

  function shipSize(name) {
    const found = state.shipsToPlace.find((s) => s.name === name);
    return found ? found.size : 2;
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
    if (!state.selectedShip || !$('#placement-waiting').hidden) return;
    clearPreview();
    const size = shipSize(state.selectedShip);
    const cells = computeCells(x, y, size, state.orientation);
    const valid = cellsValid(cells, state.selectedShip);
    cells.forEach(([cx, cy]) => {
      if (cx < 0 || cx >= BOARD_SIZE || cy < 0 || cy >= BOARD_SIZE) return;
      const cell = gridCell('grid-place', cx, cy);
      if (cell) cell.classList.add(valid ? 'ship-preview' : 'ship-preview-invalid');
    });

    const inside = cells.every(([cx, cy]) => cx >= 0 && cx < BOARD_SIZE && cy >= 0 && cy < BOARD_SIZE);
    if (!inside) return;
    const grid = $('#grid-place');
    if (!grid) return;
    makeShipVisual(grid, state.selectedShip, cells, valid ? 'ghost' : 'ghost invalid', valid ? 'selected' : 'normal');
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
    const wasAlreadyPlaced = Boolean(state.placedShips[placedName]);
    state.placedShips[placedName] = { cells };

    if (!wasAlreadyPlaced) {
      const nextUnplaced = state.shipsToPlace.find((s) => !state.placedShips[s.name]);
      state.selectedShip = nextUnplaced ? nextUnplaced.name : placedName;
    }

    renderPlacedShips();
    renderShipRoster();

    if (!skipPreview && state.selectedShip && !state.placedShips[state.selectedShip]) {
      previewPlacement(x, y);
    }
    return true;
  }

  function renderPlacedShips() {
    clearPreview();
    clearShipVisuals('grid-place');
    Object.entries(state.placedShips).forEach(([name, ship]) => {
      const isSelected = name === state.selectedShip;
      addShipVisual('grid-place', name, ship.cells, isSelected ? 'selected' : 'normal');
    });
  }

  function rotateSelectedShip() {
    if (!$('#placement-waiting').hidden) return;
    const nextOri = state.orientation === 'h' ? 'v' : 'h';
    state.orientation = nextOri;

    // If the currently selected ship is already placed on the board, try rotating it in place!
    if (state.selectedShip && state.placedShips[state.selectedShip]) {
      const ship = state.placedShips[state.selectedShip];
      const sorted = [...ship.cells].sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
      const origin = sorted[0];
      const clamped = clampShipOrigin(origin[0], origin[1], shipSize(state.selectedShip), nextOri);
      const rotatedCells = computeCells(clamped.x, clamped.y, shipSize(state.selectedShip), nextOri);
      if (cellsValid(rotatedCells, state.selectedShip)) {
        state.placedShips[state.selectedShip] = { cells: rotatedCells };
        renderPlacedShips();
        renderShipRoster();
        return;
      } else {
        toast('Không đủ chỗ xoay tại chỗ — bấm một ô trống để đặt theo hướng mới.', 2200);
      }
    }

    if (touchDrag.active && touchDrag.rawX !== null && state.selectedShip) {
      const pos = clampShipOrigin(touchDrag.rawX, touchDrag.rawY, shipSize(state.selectedShip), state.orientation);
      touchDrag.x = pos.x;
      touchDrag.y = pos.y;
      previewPlacement(pos.x, pos.y);
      return;
    }
    const hovered = document.querySelector('#grid-place .cell:hover');
    if (hovered) previewPlacement(Number(hovered.dataset.x), Number(hovered.dataset.y));
  }

  $('#btn-rotate').addEventListener('click', rotateSelectedShip);

  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key.toLowerCase() !== 'r') return;
    if (state.activeScreen !== 'screen-placement') return;
    if (!state.selectedShip) return;
    rotateSelectedShip();
  });

  $('#btn-reset-place').addEventListener('click', () => {
    if (!$('#placement-waiting').hidden) return;
    resetTouchDrag();
    state.placedShips = {};
    state.orientation = 'h';
    state.selectedShip = state.shipsToPlace[0] ? state.shipsToPlace[0].name : null;
    renderPlacedShips();
    renderShipRoster();
  });

  $('#btn-random-place').addEventListener('click', () => {
    if (!$('#placement-waiting').hidden) return;
    resetTouchDrag();
    state.placedShips = {};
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
          placed = true;
        }
      }
    }
    state.selectedShip = state.shipsToPlace[3] ? state.shipsToPlace[3].name : state.shipsToPlace[0]?.name || null;
    if (state.selectedShip && state.placedShips[state.selectedShip]) {
      const cells = state.placedShips[state.selectedShip].cells;
      state.orientation = cells.every((c) => c[1] === cells[0][1]) ? 'h' : 'v';
    }
    renderPlacedShips();
    renderShipRoster();
  });

  $('#btn-confirm-place').addEventListener('click', () => {
    const ships = Object.entries(state.placedShips).map(([name, ship]) => ({ name, cells: ship.cells }));
    state.socket.emit('place_ships', { roomId: state.roomId, ships });
  });

  // ---------------- Battle Screen (Page 6) ----------------
  function buildBattleScreen() {
    state.sunkOwn = new Set();
    state.sunkEnemy = new Set();
    state.revealedEnemyShips = [];
    state.battle = { shots: 0, hits: 0, history: [] };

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
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.x = x;
        cell.dataset.y = y;
        ownGrid.appendChild(cell);
      }
    }

    $('#battle-log').innerHTML = '';
    $('#battle-chat-messages').innerHTML = '';
    $('#battle-chat-input').value = '';
    $('#battle-chat-stage').innerHTML = '';
    state.unreadChatCount = 0;
    $('#chat-unread-badge').hidden = true;
    setBattleFeedTab('log');
    updateBattleMetrics();
    renderEnemyFleetTracker();
    updateOwnFleetStatus();

    requestAnimationFrame(() => {
      Object.entries(state.placedShips).forEach(([name, ship]) => {
        addShipVisual('grid-own', name, ship.cells, 'normal');
      });
    });
  }

  function updateBattleMetrics() {
    const { shots, hits } = state.battle;
    const acc = shots > 0 ? `${Math.round((hits / shots) * 100)}%` : '0%';
    $('#battle-shots').textContent = String(shots);
    $('#battle-hits').textContent = String(hits);
    $('#battle-accuracy').textContent = acc;
  }

  function updateOwnFleetStatus() {
    const total = state.shipsToPlace.length || 5;
    const afloat = Math.max(0, total - state.sunkOwn.size);
    $('#own-fleet-status').textContent = `${afloat}/${total} còn nổi`;
  }

  function renderEnemyFleetTracker() {
    const list = $('#enemy-fleet-list');
    const ships = state.shipsToPlace.length
      ? state.shipsToPlace
      : [
          { name: 'Carrier', size: 5 },
          { name: 'Battleship', size: 4 },
          { name: 'Cruiser', size: 3 },
          { name: 'Submarine', size: 3 },
          { name: 'Destroyer', size: 2 },
        ];

    $('#enemy-fleet-status').textContent = `${state.sunkEnemy.size}/${ships.length} đã chìm`;
    list.innerHTML = '';

    for (const ship of ships) {
      const isSunk = state.sunkEnemy.has(ship.name);
      const row = document.createElement('div');
      row.className = `enemy-fleet-row${isSunk ? ' is-sunk' : ''}`;
      const squares = Array.from({ length: ship.size }, () => '<span class="fleet-sq"></span>').join('');
      row.innerHTML = `
        <div class="enemy-fleet-left">
          <div class="fleet-squares" aria-hidden="true">${squares}</div>
          <span class="enemy-fleet-name">${shipLabel(ship.name)} (${ship.size})</span>
        </div>
        <span class="enemy-fleet-tag">${isSunk ? 'ĐÃ CHÌM' : 'CÒN NỔI'}</span>
      `;
      list.appendChild(row);
    }
  }

  function fireAt(x, y) {
    if (!state.myTurn) return;
    const cell = gridCell('grid-enemy', x, y);
    if (cell && (cell.classList.contains('hit') || cell.classList.contains('miss') || cell.classList.contains('sunk-cell'))) {
      return;
    }
    state.socket.emit('fire', { roomId: state.roomId, x, y });
  }

  function markEnemyCellsSunk(cells) {
    if (!Array.isArray(cells)) return;
    cells.forEach(([x, y]) => {
      const cell = gridCell('grid-enemy', x, y);
      if (!cell) return;
      cell.classList.remove('hit');
      cell.classList.add('sunk-cell');
      cell.dataset.sunk = 'true';
    });
  }

  function handleFireResult({ x, y, isHit, sunkShip, sunkShipCells, gameOver, firedBy, autoFired, revealShips, matchId, isBot, turnDeadline, turnDurationMs }) {
    const gridId = firedBy === 'you' ? 'grid-enemy' : 'grid-own';
    const cell = gridCell(gridId, x, y);

    if (firedBy === 'you') {
      state.battle.shots++;
      if (isHit) state.battle.hits++;
      updateBattleMetrics();
    }

    const turnNumber = state.battle.history.length + 1;
    state.battle.history.push({
      turn: turnNumber,
      firedBy,
      x,
      y,
      isHit,
      sunkShip: sunkShip || null,
      sunkShipCells: Array.isArray(sunkShipCells) ? sunkShipCells : null,
    });

    if (cell) {
      cell.classList.add(isHit ? 'hit' : 'miss');
      showShotEffect(gridId, x, y, isHit);
    }

    if (sunkShip) {
      const cells = Array.isArray(sunkShipCells)
        ? sunkShipCells
        : (firedBy === 'opponent' ? state.placedShips[sunkShip]?.cells : null);

      if (firedBy === 'you') {
        state.sunkEnemy.add(sunkShip);
        if (cells) {
          markEnemyCellsSunk(cells);
          addShipVisual('grid-enemy', sunkShip, cells, 'sunk');
        }
        renderEnemyFleetTracker();
      } else {
        state.sunkOwn.add(sunkShip);
        if (cells) addShipVisual('grid-own', sunkShip, cells, 'sunk');
        updateOwnFleetStatus();
      }
    }

    logEntry({ x, y, isHit, sunkShip, firedBy });

    if (autoFired) {
      toast(
        firedBy === 'you'
          ? 'Hết 30s — hệ thống tự động khai hỏa!'
          : `${state.opponentName} hết giờ — tự động khai hỏa!`,
        2200
      );
    }

    if (!gameOver) {
      if (!isHit) {
        state.myTurn = firedBy !== 'you';
        setTimeout(() => {
          if (state.activeScreen !== 'screen-battle') return;
          if (state.myTurn) {
            showTurnBanner('LƯỢT CỦA BẠN', 'Đến lượt bạn — chọn mục tiêu để khai hỏa', 'teal');
          } else {
            showTurnBanner('LƯỢT ĐỐI THỦ', `${state.opponentName} đang tấn công hạm đội của bạn...`, 'orange');
          }
        }, 380);
      } else if (firedBy === 'you') {
        state.myTurn = true;
        if (!autoFired) {
          toast(sunkShip ? `Đánh chìm ${shipLabel(sunkShip)}! Tiếp tục khai hỏa.` : 'Bắn trúng! Tiếp tục khai hỏa.', 1600);
        }
      }
      setTurnIndicator();
      startTurnCountdown(turnDeadline, turnDurationMs);
    } else {
      stopTurnCountdown();
      state.revealedEnemyShips = Array.isArray(revealShips) ? revealShips : [];
      state.lastMatchId = matchId || null;
      state.lastMatchIsBot = Boolean(isBot);
      const youWon = firedBy === 'you';
      if (state.username && !state.isGuest) {
        if (youWon) state.wins++;
        else state.losses++;
        updateUserViews();
      }
      state.roomId = null;
      setTimeout(() => showGameOver(youWon), 850);
    }
  }

  function logEntry({ x, y, isHit, sunkShip, firedBy }) {
    const log = $('#battle-log');
    const coord = coordLabel(x, y);
    const isYou = firedBy === 'you';
    const actorText = isYou ? 'BẠN' : opponentShortName();

    const row = document.createElement('div');
    row.className = 'log-row';
    let msg = 'Trượt';
    if (sunkShip) {
      row.classList.add('log-sunk');
      msg = `Đánh chìm ${shipLabel(sunkShip)}!`;
    } else if (isHit) {
      row.classList.add('log-hit');
      msg = 'Trúng!';
    } else {
      row.classList.add('log-miss');
    }

    const actorEl = document.createElement('span');
    actorEl.className = `log-actor${isYou ? ' is-you' : ''}`;
    actorEl.textContent = actorText;

    const coordEl = document.createElement('span');
    coordEl.className = 'log-coord';
    coordEl.textContent = coord;

    const msgEl = document.createElement('span');
    msgEl.className = 'log-msg';
    msgEl.textContent = msg;

    row.append(actorEl, coordEl, msgEl);
    log.prepend(row);
    log.scrollTop = 0;
  }

  function setTurnIndicator() {
    const el = $('#turn-indicator');
    const txt = $('#turn-indicator-text');
    const hint = $('#turn-hint');
    const enemyCard = $('#enemy-board-card');

    txt.textContent = state.myTurn ? 'LƯỢT CỦA BẠN' : 'LƯỢT ĐỐI THỦ';
    el.classList.toggle('your-turn', state.myTurn);
    el.classList.toggle('their-turn', !state.myTurn);
    hint.textContent = state.myTurn
      ? 'Chọn một ô trên vùng biển địch để khai hỏa.'
      : `${state.opponentName} đang ngắm bắn hạm đội của bạn…`;
    if (enemyCard) enemyCard.classList.toggle('active-turn', state.myTurn);
  }

  // ================================================================
  //  HÌNH VẼ TÀU CHI TIẾT (giữ nguyên thiết kế tàu gốc)
  // ================================================================
  function shipPalette(name) {
    const palettes = {
      Carrier:    { deck: '#78848c', hull: '#2b343a', stripe: '#cdd7dd', window: '#eef4f7', shadow: '#232c32' },
      Battleship: { deck: '#6f7a82', hull: '#283137', stripe: '#c5cfd6', window: '#e8eff3', shadow: '#1f272d' },
      Cruiser:    { deck: '#69767f', hull: '#242e35', stripe: '#bcc7cf', window: '#e3ecf1', shadow: '#1b242a' },
      Submarine:  { deck: '#5c6971', hull: '#1e272c', stripe: '#aab6bd', window: '#dbe5ea', shadow: '#151c21' },
      Destroyer:  { deck: '#737e86', hull: '#2d363c', stripe: '#c9d2d8', window: '#edf2f5', shadow: '#212a2f' },
    };
    return palettes[name] || palettes.Destroyer;
  }

  function shipSvgMarkup(shipName, len, w, h, opts = {}) {
    const p = shipPalette(shipName);
    const uid = `sh${Math.random().toString(36).slice(2, 8)}`;
    const k = h / 34;
    const sw = (n) => Math.max(0.3, n * k).toFixed(2);
    const midY = h / 2;
    const half = h * 0.29;
    const stern = w * 0.03;
    const bow = w * 0.985;
    const taper = Math.min(h * 0.85, w * 0.42);
    const shoulder = bow - taper;

    const hull = `
      M ${stern} ${midY - half * 0.74}
      L ${shoulder} ${midY - half}
      Q ${bow - taper * 0.3} ${midY - half * 0.52} ${bow} ${midY}
      Q ${bow - taper * 0.3} ${midY + half * 0.52} ${shoulder} ${midY + half}
      L ${stern} ${midY + half * 0.74}
      Q ${stern - h * 0.075} ${midY} ${stern} ${midY - half * 0.74}
      Z`;

    const dIn = half * 0.58;
    const deck = `
      M ${stern + w * 0.015} ${midY - dIn * 0.8}
      L ${shoulder} ${midY - dIn}
      Q ${bow - taper * 0.45} ${midY - dIn * 0.5} ${bow - taper * 0.18} ${midY}
      Q ${bow - taper * 0.45} ${midY + dIn * 0.5} ${shoulder} ${midY + dIn}
      L ${stern + w * 0.015} ${midY + dIn * 0.8}
      Z`;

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
    const isVertical = Boolean(opts.vertical);
    const vbW = isVertical ? h : w;
    const vbH = isVertical ? w : h;
    const svgW = opts.responsive ? '100%' : w;
    const svgH = opts.responsive ? '100%' : h;

    const body = `
  <path d="${hull}" fill="${p.shadow}" opacity="0.4" transform="translate(${1.2 * k},${2 * k})"/>
  <path d="${hull}" fill="url(#${uid}-h)" stroke="${p.hull}" stroke-width="${sw(1.1)}" stroke-linejoin="round"/>
  <path d="${deck}" fill="url(#${uid}-d)" opacity="0.9"/>
  ${showDetail ? rails.join('') : ''}
  ${showDetail ? guns.join('') : ''}
  ${showDetail ? superstructure : ''}
  <path d="${hull}" fill="none" stroke="${p.stripe}" stroke-width="${sw(0.7)}" opacity="0.45"/>`;

    return `
<svg width="${svgW}" height="${svgH}" viewBox="0 0 ${vbW} ${vbH}" aria-hidden="true"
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
  ${isVertical ? `<g transform="translate(${h}, 0) rotate(90)">${body}</g>` : body}
</svg>`;
  }

  function shipThumb(shipName, len) {
    const w = 14 + len * 15;
    const h = 22;
    return `<span class="ship-thumb">${shipSvgMarkup(shipName, len, w, h)}</span>`;
  }

  function makeShipVisual(grid, shipName, cells, extraClass, variant = 'normal') {
    const horizontal = cells.every(([, y]) => y === cells[0][1]);
    const minX = Math.min(...cells.map(([x]) => x));
    const minY = Math.min(...cells.map(([, y]) => y));
    const len = cells.length;

    const visual = document.createElement('div');
    visual.className = `ship-visual${extraClass ? ` ${extraClass}` : ''}`;
    if (variant === 'selected' && !extraClass) visual.classList.add('selected-ship');
    if (variant === 'sunk') visual.classList.add('sunk');
    visual.dataset.shipName = shipName;

    const cellPct = 100 / BOARD_SIZE;
    visual.style.left = `${minX * cellPct}%`;
    visual.style.top = `${minY * cellPct}%`;
    visual.style.width = `${(horizontal ? len : 1) * cellPct}%`;
    visual.style.height = `${(horizontal ? 1 : len) * cellPct}%`;

    const unit = 40;
    visual.innerHTML = shipSvgMarkup(shipName, len, len * unit, unit, {
      vertical: !horizontal,
      responsive: true,
    });

    grid.appendChild(visual);
    return visual;
  }

  function addShipVisual(gridId, shipName, cells, variant = 'normal') {
    if (!Array.isArray(cells) || !cells.length) return;
    const grid = $(`#${gridId}`);
    if (!grid) return;

    const old = grid.querySelector(`.ship-visual[data-ship-name="${shipName}"]`);
    if (old) old.remove();

    makeShipVisual(grid, shipName, cells, null, variant);
  }

  function clearShipVisuals(gridId, selector = '.ship-visual') {
    const grid = $(`#${gridId}`);
    if (!grid) return;
    grid.querySelectorAll(selector).forEach((el) => el.remove());
  }

  // ---------------- Game Over & Interactive Replay (Page 7) ----------------
  const TROPHY_SVG = `
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
      <path d="M4 22h16"/>
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
    </svg>`;

  const DEFEAT_SVG = `
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10"/>
      <line x1="15" y1="9" x2="9" y2="15"/>
      <line x1="9" y1="9" x2="15" y2="15"/>
    </svg>`;

  function showGameOver(youWon, customSub) {
    setRematchButtonState(false);
    const hero = $('#gameover-hero');
    hero.classList.toggle('is-defeat', !youWon);
    $('#gameover-icon').innerHTML = youWon ? TROPHY_SVG : DEFEAT_SVG;
    $('#gameover-kicker').textContent = `TRẬN ĐẤU KẾT THÚC · VS ${String(state.opponentName || 'ĐỐI THỦ').toUpperCase()}`;
    $('#gameover-title').textContent = youWon ? 'CHIẾN THẮNG!' : 'THẤT BẠI!';
    $('#gameover-sub').textContent = customSub || (youWon
      ? 'Hạm đội của bạn đã đánh chìm toàn bộ đối thủ. Một trận ra trò, thuyền trưởng.'
      : 'Hạm đội của bạn đã bị đánh chìm hoàn toàn. Chỉnh đốn đội hình và tái đấu!');

    const { shots, hits, history } = state.battle;
    const totalShips = state.shipsToPlace.length || 5;
    const remaining = Math.max(0, totalShips - state.sunkOwn.size);
    $('#go-shots').textContent = String(shots);
    $('#go-hits').textContent = String(hits);
    $('#go-accuracy').textContent = shots > 0 ? `${Math.round((hits / shots) * 100)}%` : '0%';
    $('#go-remaining').textContent = `${remaining}/${totalShips}`;

    const totalTurns = history.length;
    state.replayTurn = totalTurns;
    const slider = $('#replay-slider');
    slider.min = '0';
    slider.max = String(totalTurns);
    slider.value = String(totalTurns);

    showScreen('screen-gameover');
    requestAnimationFrame(() => {
      buildReplayTimeline();
      renderReplayAtTurn(totalTurns);
    });
  }

  function updateSliderTrackFill() {
    const slider = $('#replay-slider');
    const max = Number(slider.max) || 0;
    const val = Number(slider.value) || 0;
    const pct = max > 0 ? (val / max) * 100 : 100;
    slider.style.background = `linear-gradient(to right, #ff7a1a 0%, #ff7a1a ${pct}%, #1b2d42 ${pct}%, #1b2d42 100%)`;
  }

  function renderReviewGridAtTurn(gridId, ships, shots) {
    const grid = $(`#${gridId}`);
    if (!grid) return;
    grid.innerHTML = '';

    const shotMap = new Map();
    for (const s of shots) {
      shotMap.set(`${s.x},${s.y}`, s.isHit);
    }

    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.x = x;
        cell.dataset.y = y;
        const key = `${x},${y}`;
        if (shotMap.has(key)) {
          cell.classList.add(shotMap.get(key) ? 'hit' : 'miss');
        }
        grid.appendChild(cell);
      }
    }

    let sunkCount = 0;
    for (const ship of ships) {
      const isSunkAtTurn = ship.cells.length > 0 && ship.cells.every(([cx, cy]) => shotMap.get(`${cx},${cy}`) === true);
      if (isSunkAtTurn) sunkCount++;
      addShipVisual(gridId, ship.name, ship.cells, isSunkAtTurn ? 'sunk' : 'normal');
    }
    return sunkCount;
  }

  function renderReplayAtTurn(turn) {
    const total = state.battle.history.length;
    const clamped = Math.max(0, Math.min(total, Number(turn) || 0));
    state.replayTurn = clamped;

    const slider = $('#replay-slider');
    slider.value = String(clamped);
    updateSliderTrackFill();

    $('#replay-turn-label').textContent = `Lượt ${clamped} / ${total}`;
    $('#btn-replay-first').disabled = clamped <= 0;
    $('#btn-replay-prev').disabled = clamped <= 0;
    $('#btn-replay-next').disabled = clamped >= total;
    $('#btn-replay-last').disabled = clamped >= total;

    const slice = state.battle.history.slice(0, clamped);
    const enemyShots = slice.filter((m) => m.firedBy === 'you');
    const ownShots = slice.filter((m) => m.firedBy === 'opponent');

    const enemyShips = (state.revealedEnemyShips || []).map((sp) => ({ name: sp.name, cells: sp.cells }));
    const ownShips = Object.entries(state.placedShips).map(([name, sp]) => ({ name, cells: sp.cells }));
    const totalShips = state.shipsToPlace.length || 5;

    const enemySunk = renderReviewGridAtTurn('gameover-grid-enemy', enemyShips, enemyShots);
    const ownSunk = renderReviewGridAtTurn('gameover-grid-own', ownShips, ownShots);

    $('#go-enemy-sunk-label').textContent = `${enemySunk}/${totalShips} đã chìm`;
    $('#go-own-sunk-label').textContent = `${ownSunk}/${totalShips} đã chìm`;

    // Sync timeline item highlights
    $$('#gameover-timeline .timeline-item').forEach((item) => {
      const t = Number(item.dataset.turn);
      item.classList.toggle('is-active', t === clamped);
      item.classList.toggle('is-future', t > clamped);
    });
  }

  function buildReplayTimeline() {
    const container = $('#gameover-timeline');
    container.innerHTML = '';
    const keyEvents = state.battle.history.filter((m) => Boolean(m.sunkShip));

    if (keyEvents.length === 0) {
      const p = document.createElement('p');
      p.className = 'timeline-empty';
      p.textContent = 'Chưa có tàu nào bị đánh chìm trong trận đấu này.';
      container.appendChild(p);
      return;
    }

    const oppName = opponentShortName();
    for (const ev of keyEvents) {
      const isYou = ev.firedBy === 'you';
      const coord = coordLabel(ev.x, ev.y);
      const item = document.createElement('div');
      item.className = 'timeline-item';
      item.dataset.turn = String(ev.turn);
      item.title = `Nhảy tới lượt ${ev.turn}`;

      const dot = document.createElement('span');
      dot.className = `timeline-dot${isYou ? ' is-you' : ''}`;

      const turnEl = document.createElement('span');
      turnEl.className = 'timeline-turn';
      turnEl.textContent = `Lượt ${ev.turn}`;

      const desc = document.createElement('div');
      desc.className = 'timeline-desc';
      if (isYou) {
        desc.innerHTML = `<strong class="text-teal">Bạn</strong> đánh chìm ${shipLabel(ev.sunkShip)} địch tại ${coord}`;
      } else {
        desc.innerHTML = `<strong class="text-orange">${oppName === 'MÁY' ? 'Máy' : oppName}</strong> đánh chìm ${shipLabel(ev.sunkShip)} của bạn`;
      }

      item.append(dot, turnEl, desc);
      item.addEventListener('click', () => renderReplayAtTurn(ev.turn));
      container.appendChild(item);
    }
  }

  $('#replay-slider').addEventListener('input', (e) => renderReplayAtTurn(Number(e.target.value)));
  $('#btn-replay-first').addEventListener('click', () => renderReplayAtTurn(0));
  $('#btn-replay-prev').addEventListener('click', () => renderReplayAtTurn(state.replayTurn - 1));
  $('#btn-replay-next').addEventListener('click', () => renderReplayAtTurn(state.replayTurn + 1));
  $('#btn-replay-last').addEventListener('click', () => renderReplayAtTurn(state.battle.history.length));

  $('#btn-play-again').addEventListener('click', () => {
    if (!state.socket) {
      resetToLobby();
      return;
    }
    if (state.lastMatchIsBot || state.lastMode === 'ai') {
      state.socket.emit('play_vs_ai');
      return;
    }
    if (state.lastMatchId) {
      if (state.rematchPending) return;
      state.socket.emit('request_rematch', { matchId: state.lastMatchId });
      return;
    }
    if (state.lastMode === 'queue') {
      state.socket.emit('join_queue');
    } else {
      resetToLobby();
    }
  });

  $('#btn-back-lobby').addEventListener('click', () => {
    resetToLobby();
  });

  // ---------------- Grid Helpers ----------------
  function gridCell(gridId, x, y) {
    return document.querySelector(`#${gridId} .cell[data-x="${x}"][data-y="${y}"]`);
  }

  function buildAxisLabels(xId, yId) {
    const xEl = $(`#${xId}`);
    const yEl = $(`#${yId}`);
    if (xEl) xEl.innerHTML = COL_LABELS.map((l) => `<span>${l}</span>`).join('');
    if (yEl) yEl.innerHTML = ROW_LABELS.map((l) => `<span>${l}</span>`).join('');
  }

  // ---------------- Boot ----------------
  if (window.Draken2048) {
    window.Draken2048.init({
      apiBase,
      toast,
      createAvatarNode,
      renderAvatarElement,
      getSocket: () => state.socket,
      getAccount: () => ({
        token: state.token,
        username: state.username,
        isGuest: state.isGuest || !state.token,
        best2048: state.best2048 || 0,
        best2048Tile: state.best2048Tile || 0,
      }),
      onBestUpdated: ({ best2048, best2048Tile }) => {
        if (typeof best2048 === 'number') state.best2048 = Math.max(state.best2048 || 0, best2048);
        if (typeof best2048Tile === 'number') state.best2048Tile = Math.max(state.best2048Tile || 0, best2048Tile);
        updateUserViews();
      },
      isActiveScreen: () => state.activeScreen === 'screen-2048',
      confirmSurrender: openSurrenderConfirm,
    });
  }

  if (window.DrakenCaro) {
    window.DrakenCaro.init({
      toast,
      renderAvatarElement,
      confirmSurrender: openSurrenderConfirm,
      getSocket: () => state.socket,
      getAccount: () => ({
        username: state.username,
        isGuest: state.isGuest || !state.token,
        caroWins: state.caroWins || 0,
        caroLosses: state.caroLosses || 0,
      }),
      onStatsUpdated: ({ caroWins, caroLosses }) => {
        if (typeof caroWins === 'number') state.caroWins = caroWins;
        if (typeof caroLosses === 'number') state.caroLosses = caroLosses;
        updateUserViews();
      },
    });
  }

  if (window.DrakenChess) {
    window.DrakenChess.init({
      toast,
      renderAvatarElement,
      confirmSurrender: openSurrenderConfirm,
      getSocket: () => state.socket,
      getAccount: () => ({
        username: state.username,
        isGuest: state.isGuest || !state.token,
        chessWins: state.chessWins || 0,
        chessLosses: state.chessLosses || 0,
        chessDraws: state.chessDraws || 0,
      }),
      onStatsUpdated: ({ chessWins, chessLosses, chessDraws }) => {
        if (typeof chessWins === 'number') state.chessWins = chessWins;
        if (typeof chessLosses === 'number') state.chessLosses = chessLosses;
        if (typeof chessDraws === 'number') state.chessDraws = chessDraws;
        updateUserViews();
      },
    });
  }

  if (window.DrakenXiangqi) {
    window.DrakenXiangqi.init({
      toast,
      renderAvatarElement,
      confirmSurrender: openSurrenderConfirm,
      getSocket: () => state.socket,
      getAccount: () => ({
        username: state.username,
        isGuest: state.isGuest || !state.token,
        xiangqiWins: state.xiangqiWins || 0,
        xiangqiLosses: state.xiangqiLosses || 0,
        xiangqiDraws: state.xiangqiDraws || 0,
      }),
      onStatsUpdated: ({ xiangqiWins, xiangqiLosses, xiangqiDraws }) => {
        if (typeof xiangqiWins === 'number') state.xiangqiWins = xiangqiWins;
        if (typeof xiangqiLosses === 'number') state.xiangqiLosses = xiangqiLosses;
        if (typeof xiangqiDraws === 'number') state.xiangqiDraws = xiangqiDraws;
        updateUserViews();
      },
    });
  }

  if (window.DrakenSudoku) {
    window.DrakenSudoku.init({
      apiBase,
      toast,
      createAvatarNode,
      renderAvatarElement,
      confirmSurrender: openSurrenderConfirm,
      getSocket: () => state.socket,
      getAccount: () => ({
        token: state.token,
        username: state.username,
        isGuest: state.isGuest || !state.token,
        sudokuSummary: state.sudokuSummary,
      }),
      onSummaryUpdated: (summary) => {
        if (summary) state.sudokuSummary = summary;
        updateUserViews();
      },
      isActiveScreen: () => state.activeScreen === 'screen-sudoku',
    });
  }

  if (window.DrakenLudo) {
    window.DrakenLudo.init({
      apiBase,
      toast,
      createAvatarNode,
      renderAvatarElement,
      confirmSurrender: openSurrenderConfirm,
      getSocket: () => state.socket,
      getAccount: () => ({
        username: state.username,
        isGuest: state.isGuest || !state.token,
        ludoWins: state.ludoWins || 0,
        ludoLosses: state.ludoLosses || 0,
      }),
      onStatsUpdated: ({ ludoWins, ludoLosses }) => {
        if (typeof ludoWins === 'number') state.ludoWins = ludoWins;
        if (typeof ludoLosses === 'number') state.ludoLosses = ludoLosses;
        updateUserViews();
      },
      isActiveScreen: () => state.activeScreen === 'screen-ludo',
    });
  }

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
      error: params.get('oauth_error'),
    };
  }

  function consumeRoomQuery() {
    const params = new URLSearchParams(window.location.search || '');
    const code = (params.get('room') || '').trim().toUpperCase();
    if (!code) return null;
    params.delete('room');
    const nextSearch = params.toString();
    history.replaceState(null, '', window.location.pathname + (nextSearch ? `?${nextSearch}` : '') + window.location.hash);
    return code;
  }

  (function boot() {
    loadOAuthProviders();
    state.autoJoinRoomCode = consumeRoomQuery();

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
      if (state.username) updateUserViews();
      fetch(`${apiBase()}/api/me`, { headers: { Authorization: `Bearer ${state.token}` } })
        .then((res) => (res.ok ? res.json() : Promise.reject()))
        .then((data) => {
          state.isGuest = false;
          state.username = data.username;
          state.avatar = data.avatar || null;
          state.hasGoogle = Boolean(data.hasGoogle);
          state.wins = data.wins || 0;
          state.losses = data.losses || 0;
          state.best2048 = data.best2048 || 0;
          state.best2048Tile = data.best2048Tile || 0;
          state.caroWins = data.caroWins || 0;
          state.caroLosses = data.caroLosses || 0;
          state.chessWins = data.chessWins || 0;
          state.chessLosses = data.chessLosses || 0;
          state.chessDraws = data.chessDraws || 0;
          state.xiangqiWins = data.xiangqiWins || 0;
          state.xiangqiLosses = data.xiangqiLosses || 0;
          state.xiangqiDraws = data.xiangqiDraws || 0;
          state.ludoWins = data.ludoWins || 0;
          state.ludoLosses = data.ludoLosses || 0;
          state.sudokuSummary = data.sudokuSummary || null;
          localStorage.setItem('bs_username', data.username);
          updateUserViews();
          if (window.Draken2048) window.Draken2048.syncAccount();
          if (window.DrakenCaro) window.DrakenCaro.updateMyRecordHeader();
          if (window.DrakenChess) window.DrakenChess.updateMyRecordHeader();
          if (window.DrakenXiangqi) window.DrakenXiangqi.updateMyRecordHeader();
          if (window.DrakenSudoku) window.DrakenSudoku.syncAccount();
          if (window.DrakenLudo) window.DrakenLudo.updateMyRecordHeader();
          syncFriendsCardVisibility();
          fetchFriends();
          connectSocket();
          const resumeLudo = !state.autoJoinRoomCode && window.DrakenLudo && window.DrakenLudo.hasPendingReconnect();
          const resumeXiangqi = !state.autoJoinRoomCode && !resumeLudo && window.DrakenXiangqi && window.DrakenXiangqi.hasPendingReconnect();
          showScreen(state.autoJoinRoomCode ? 'screen-lobby' : (resumeLudo ? 'screen-ludo' : (resumeXiangqi ? 'screen-xiangqi' : 'screen-hub')));

          if (oauth && oauth.token) {
            toast(oauth.linked ? 'Đã liên kết Google thành công!' : 'Đăng nhập bằng Google thành công!', 4000);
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
