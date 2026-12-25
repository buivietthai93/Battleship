(() => {
  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const MAT_VAL = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

  // Crisp classic Staunton SVG pieces (Chess.com-style white & dark charcoal with clean outlines)
  function pieceSvg(code) {
    if (!code) return '';
    const isW = code[0] === 'w';
    const type = code[1];
    const fill = isW ? '#ffffff' : '#3a3937';
    const stroke = isW ? '#1d1d1b' : '#111111';
    const detail = isW ? '#1d1d1b' : '#d6d4cf';
    const shade = isW ? '#e5e5df' : '#262523';

    if (type === 'P') {
      return `<svg viewBox="0 0 45 45" aria-hidden="true">
        <path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M13 36.5h19" stroke="${detail}" stroke-width="1.3" stroke-linecap="round" opacity="0.6"/>
      </svg>`;
    }

    if (type === 'R') {
      return `<svg viewBox="0 0 45 45" aria-hidden="true">
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/>
          <path d="M34 14l-3 3H14l-3-3"/>
          <path d="M31 17v12.5H14V17"/>
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/>
          <path d="M11 14h23" fill="none" stroke="${detail}" stroke-width="1.2"/>
          <path d="M14 29.5h17" fill="none" stroke="${detail}" stroke-width="1.2"/>
        </g>
      </svg>`;
    }

    if (type === 'N') {
      return `<svg viewBox="0 0 45 45" aria-hidden="true">
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/>
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.04-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.99-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.99 2.5-3c1 0 1 3 1 3"/>
          <circle cx="15" cy="15.5" r="1.2" fill="${detail}" stroke="none"/>
          <path d="M9.5 25.5a.5.5 0 1 1-1 0 .5.5 0 0 1 1 0z" fill="${detail}" stroke="none"/>
          <path d="M14.5 36.5h22" fill="none" stroke="${detail}" stroke-width="1.3" opacity="0.65"/>
        </g>
      </svg>`;
    }

    if (type === 'B') {
      return `<svg viewBox="0 0 45 45" aria-hidden="true">
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z"/>
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/>
          <circle cx="22.5" cy="8" r="2.6"/>
          <path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke="${detail}" stroke-width="1.5"/>
        </g>
      </svg>`;
    }

    if (type === 'Q') {
      return `<svg viewBox="0 0 45 45" aria-hidden="true">
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="6" cy="12" r="2.5"/>
          <circle cx="14" cy="9" r="2.5"/>
          <circle cx="22.5" cy="8" r="2.5"/>
          <circle cx="31" cy="9" r="2.5"/>
          <circle cx="39" cy="12" r="2.5"/>
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/>
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/>
          <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="${detail}" stroke-width="1.3"/>
        </g>
      </svg>`;
    }

    if (type === 'K') {
      return `<svg viewBox="0 0 45 45" aria-hidden="true">
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22.5 11.63V6M20 8h5" fill="none" stroke="${stroke}" stroke-width="2"/>
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" fill="${shade}"/>
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/>
          <path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none" stroke="${detail}" stroke-width="1.35"/>
        </g>
      </svg>`;
    }

    return '';
  }

  let cfg = {
    toast: () => {},
    renderAvatarElement: null,
    getSocket: () => null,
    getAccount: () => ({ username: null, isGuest: true, chessWins: 0, chessLosses: 0, chessDraws: 0 }),
    onStatsUpdated: () => {},
  };

  let initialized = false;
  let boundSocket = null;
  let audioCtx = null;

  const state = {
    view: 'lobby', // 'lobby' | 'searching' | 'room' | 'match'
    selectedMins: 10,
    aiDifficulty: 'medium',
    aiColor: 'w',
    room: null,
    queueMins: 10,
    queueStartedAt: 0,
    queueTimerId: null,

    // Active match
    matchId: null,
    lastMatchId: null,
    isBot: false,
    yourColor: 'w',
    oppColor: 'b',
    flipped: false,
    turn: 'w',
    yourTurn: false,
    board: null,
    legalMoves: {},
    inCheck: false,
    checkKing: null,
    lastMove: null,
    history: [],
    captured: { w: [], b: [] },
    clocks: { w: 600000, b: 600000 },
    clockAnchorAt: 0,
    clockTimerId: null,
    selectedSq: null, // [r, c]
    pendingPromo: null, // { from, to }
    ended: false,
    selfInfo: null,
    oppInfo: null,
    series: { self: 0, opponent: 0 },
    canRematch: false,
    rematchPending: false,
    incomingRematch: false,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  function formatClock(ms) {
    const clamped = Math.max(0, Number(ms) || 0);
    if (clamped < 20000) {
      const secs = Math.floor(clamped / 1000);
      const tenths = Math.floor((clamped % 1000) / 100);
      return `0:${String(secs).padStart(2, '0')}.${tenths}`;
    }
    const totalSec = Math.ceil(clamped / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatMMSS(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }

  // ---------------- Web Audio SFX ----------------
  function playTone(freq, dur, type = 'triangle', gainVal = 0.045, delay = 0) {
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch {}
  }

  function playMoveSfx(move, inCheck) {
    if (inCheck) {
      playTone(620, 0.11, 'sawtooth', 0.04);
      playTone(820, 0.13, 'triangle', 0.045, 0.06);
      return;
    }
    if (move && move.captured) {
      playTone(190, 0.09, 'square', 0.045);
      playTone(130, 0.08, 'triangle', 0.04, 0.03);
    } else {
      playTone(300, 0.06, 'triangle', 0.04);
    }
  }

  function playEndSfx(outcome) {
    if (outcome === 'win') {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => playTone(f, 0.2, 'triangle', 0.055, idx * 0.08));
    } else if (outcome === 'lose') {
      playTone(230, 0.16, 'sawtooth', 0.03, 0);
      playTone(165, 0.24, 'sawtooth', 0.03, 0.13);
    } else {
      playTone(440, 0.14, 'sine', 0.04);
    }
  }

  // ---------------- View Helpers ----------------
  function syncView() {
    $('#chess-view-lobby').hidden = state.view !== 'lobby';
    $('#chess-view-searching').hidden = state.view !== 'searching';
    $('#chess-view-room').hidden = state.view !== 'room';
    $('#chess-view-match').hidden = state.view !== 'match';
  }

  function updateMyRecordHeader() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    const w = Number(acc.chessWins) || 0;
    const d = Number(acc.chessDraws) || 0;
    const l = Number(acc.chessLosses) || 0;
    const el = $('#chess-my-record');
    if (el) el.textContent = `${w}T · ${d}H · ${l}B`;
  }

  function stopQueueTimer() {
    clearInterval(state.queueTimerId);
    state.queueTimerId = null;
  }

  function startQueueTimer() {
    stopQueueTimer();
    state.queueStartedAt = Date.now();
    $('#chess-queue-timer').textContent = '00:00';
    state.queueTimerId = setInterval(() => {
      $('#chess-queue-timer').textContent = formatMMSS(Date.now() - state.queueStartedAt);
    }, 500);
  }

  function stopClocks() {
    clearInterval(state.clockTimerId);
    state.clockTimerId = null;
  }

  function getBottomColor() {
    return state.flipped ? state.oppColor : state.yourColor;
  }

  function getTopColor() {
    return getBottomColor() === 'w' ? 'b' : 'w';
  }

  function renderClockDisplays() {
    const topColor = getTopColor();
    const botColor = getBottomColor();
    const topEl = $('#chess-top-clock');
    const botEl = $('#chess-bottom-clock');
    if (!topEl || !botEl) return;

    if (state.isBot) {
      topEl.textContent = '∞';
      botEl.textContent = '∞';
      topEl.classList.remove('is-active', 'is-low');
      botEl.classList.remove('is-active', 'is-low');
      return;
    }

    const elapsed = !state.ended && state.clockAnchorAt ? Math.max(0, Date.now() - state.clockAnchorAt) : 0;
    const live = {
      w: state.turn === 'w' ? Math.max(0, state.clocks.w - elapsed) : state.clocks.w,
      b: state.turn === 'b' ? Math.max(0, state.clocks.b - elapsed) : state.clocks.b,
    };

    const topMs = live[topColor];
    const botMs = live[botColor];

    topEl.textContent = formatClock(topMs);
    botEl.textContent = formatClock(botMs);

    topEl.classList.toggle('is-active', !state.ended && state.turn === topColor);
    botEl.classList.toggle('is-active', !state.ended && state.turn === botColor);
    topEl.classList.toggle('is-low', !state.ended && state.turn === topColor && topMs <= 20000);
    botEl.classList.toggle('is-low', !state.ended && state.turn === botColor && botMs <= 20000);
  }

  function startClockLoop() {
    stopClocks();
    renderClockDisplays();
    if (state.isBot || state.ended) return;
    state.clockTimerId = setInterval(renderClockDisplays, 100);
  }

  function returnToLobby() {
    stopQueueTimer();
    stopClocks();
    state.view = 'lobby';
    state.room = null;
    state.matchId = null;
    state.ended = false;
    state.selectedSq = null;
    state.pendingPromo = null;
    $('#chess-promo-overlay').hidden = true;
    $('#chess-result-banner').hidden = true;
    $('#chess-draw-offer-bar').hidden = true;
    syncView();
    updateMyRecordHeader();
  }

  // ---------------- Room Rendering ----------------
  function renderRoomCodeTiles(code) {
    const host = $('#chess-room-code');
    const chars = String(code || '-----').padEnd(5, '-').slice(0, 5).split('');
    if (host) host.innerHTML = chars.map((ch) => `<span class="code-tile">${ch}</span>`).join('');
    const inline = $('#chess-room-code-inline');
    if (inline) inline.textContent = code || '-----';
  }

  function renderRoom() {
    const r = state.room;
    if (!r) return;

    renderRoomCodeTiles(r.code);
    $('#chess-room-self-name').textContent = r.self.username;
    $('#chess-room-self-role').textContent = r.isHost ? 'CHỦ PHÒNG · BẠN' : 'BẠN';
    $('#chess-room-self-stats').textContent = r.self.isGuest
      ? 'Tài khoản khách'
      : `${r.self.chessWins || 0}T · ${r.self.chessDraws || 0}H · ${r.self.chessLosses || 0}B`;
    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#chess-room-self-avatar'), r.self.avatar, r.self.username);
    }

    $$('#chess-room-time-switch .g2048-room-mode-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.roomMins) === Number(r.minutes));
      btn.disabled = !r.isHost;
    });

    const waitSlot = $('#chess-room-wait-slot');
    const oppCard = $('#chess-room-opp-card');
    const kickBtn = $('#chess-room-kick');
    const startBtn = $('#chess-btn-start-room');
    const leaveBtn = $('#chess-btn-leave-room');
    const statusText = $('#chess-room-status-text');

    if (r.opponent) {
      waitSlot.hidden = true;
      oppCard.hidden = false;
      $('#chess-room-opp-name').textContent = r.opponent.username;
      $('#chess-room-opp-role').textContent = r.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG';
      $('#chess-room-opp-stats').textContent = r.opponent.isGuest
        ? 'Tài khoản khách'
        : `${r.opponent.chessWins || 0}T · ${r.opponent.chessDraws || 0}H · ${r.opponent.chessLosses || 0}B`;
      if (cfg.renderAvatarElement) {
        cfg.renderAvatarElement($('#chess-room-opp-avatar'), r.opponent.avatar, r.opponent.username);
      }
      kickBtn.hidden = !r.isHost;
      $('#chess-room-heading').textContent = 'SẴN SÀNG ĐẤU CỜ VUA';
      $('#chess-room-sub').textContent = r.isHost
        ? `Đối thủ đã vào phòng (${r.minutes} phút/bên). Bấm "Bắt đầu ván cờ"!`
        : `Thời gian mỗi bên: ${r.minutes} phút. Đang chờ chủ phòng bắt đầu...`;
      statusText.textContent = r.isHost
        ? 'Đã đủ 2 kỳ thủ — sẵn sàng bắt đầu (2/2)'
        : 'Đang chờ chủ phòng bắt đầu ván cờ (2/2)';
    } else {
      waitSlot.hidden = false;
      oppCard.hidden = true;
      kickBtn.hidden = true;
      $('#chess-room-heading').textContent = 'CHỜ ĐỐI THỦ VÀO PHÒNG';
      $('#chess-room-sub').textContent = 'Gửi mã phòng bên phải cho bạn bè để cùng đấu Cờ Vua.';
      statusText.textContent = 'Cần đủ 2 người chơi để bắt đầu (1/2)';
    }

    if (r.isHost) {
      startBtn.hidden = false;
      startBtn.disabled = !r.opponent;
      leaveBtn.textContent = 'Hủy phòng';
    } else {
      startBtn.hidden = true;
      leaveBtn.textContent = 'Rời phòng';
    }
  }

  // ---------------- Board, Strips & Move History Rendering ----------------
  function renderCapturedAndPlayers() {
    const topColor = getTopColor();
    const botColor = getBottomColor();
    const topInfo = topColor === state.yourColor ? state.selfInfo : state.oppInfo;
    const botInfo = botColor === state.yourColor ? state.selfInfo : state.oppInfo;

    const topName = $('#chess-top-name');
    const botName = $('#chess-bottom-name');
    if (topName && topInfo) topName.textContent = topInfo.username;
    if (botName && botInfo) botName.textContent = botInfo.username;

    if (cfg.renderAvatarElement) {
      if (topInfo) cfg.renderAvatarElement($('#chess-top-avatar'), topInfo.avatar, topInfo.username);
      if (botInfo) cfg.renderAvatarElement($('#chess-bottom-avatar'), botInfo.avatar, botInfo.username);
    }

    const topTag = $('#chess-top-color');
    const botTag = $('#chess-bottom-color');
    topTag.textContent = topColor === 'w' ? 'TRẮNG' : 'ĐEN';
    topTag.classList.toggle('is-black', topColor === 'b');
    botTag.textContent = botColor === 'w' ? 'TRẮNG' : 'ĐEN';
    botTag.classList.toggle('is-black', botColor === 'b');

    $('#chess-strip-top').classList.toggle('is-active', !state.ended && state.turn === topColor);
    $('#chess-strip-bottom').classList.toggle('is-active', !state.ended && state.turn === botColor);

    // Material calculation
    const sumMat = (arr) => (arr || []).reduce((acc, p) => acc + (MAT_VAL[p[1]] || 0), 0);
    const wMat = sumMat(state.captured.w);
    const bMat = sumMat(state.captured.b);
    const order = { Q: 0, R: 1, B: 2, N: 3, P: 4 };

    const fillCap = (el, color) => {
      if (!el) return;
      el.innerHTML = '';
      const list = (state.captured[color] || []).slice().sort((a, b) => (order[a[1]] ?? 9) - (order[b[1]] ?? 9));
      for (const p of list) {
        const span = document.createElement('span');
        span.className = 'chess-cap-piece';
        span.innerHTML = pieceSvg(p);
        el.appendChild(span);
      }
      const diff = color === 'w' ? wMat - bMat : bMat - wMat;
      if (diff > 0) {
        const adv = document.createElement('span');
        adv.className = 'chess-mat-adv';
        adv.textContent = `+${diff}`;
        el.appendChild(adv);
      }
    };

    fillCap($('#chess-top-captured'), topColor);
    fillCap($('#chess-bottom-captured'), botColor);

    const statusEl = $('#chess-turn-status');
    if (statusEl) {
      if (state.ended) {
        statusEl.textContent = 'Ván cờ kết thúc';
      } else if (state.yourTurn) {
        statusEl.textContent = state.inCheck ? 'Lượt của bạn — ĐANG BỊ CHIẾU!' : 'Lượt của bạn';
      } else {
        statusEl.textContent = state.isBot ? 'Máy AI đang suy nghĩ...' : 'Lượt đối thủ';
      }
    }

    $('#chess-series-pill').textContent = `${state.series.self} — ${state.series.opponent}`;
    $('#chess-btn-offer-draw').hidden = state.isBot || state.ended;
    $('#chess-btn-resign').hidden = state.ended;
    $('#chess-chat-card').hidden = state.isBot;
  }

  function renderMoveHistory() {
    const host = $('#chess-moves-list');
    const countEl = $('#chess-move-count');
    if (!host) return;
    const hist = state.history || [];
    if (countEl) countEl.textContent = `${hist.length} nước`;

    if (!hist.length) {
      host.innerHTML = '<p class="caro-chat-empty">Chưa có nước đi nào.</p>';
      return;
    }

    host.innerHTML = '';
    for (let i = 0; i < hist.length; i += 2) {
      const row = document.createElement('div');
      row.className = 'chess-move-row';
      const num = document.createElement('span');
      num.className = 'chess-move-num';
      num.textContent = `${Math.floor(i / 2) + 1}.`;
      const wMove = document.createElement('span');
      wMove.className = 'chess-move-w';
      wMove.textContent = hist[i] ? hist[i].san : '';
      const bMove = document.createElement('span');
      bMove.className = 'chess-move-b';
      bMove.textContent = hist[i + 1] ? hist[i + 1].san : '';
      row.append(num, wMove, bMove);
      host.appendChild(row);
    }
    host.scrollTop = host.scrollHeight;
  }

  function getSelectedTargets() {
    if (!state.selectedSq) return [];
    const key = `${state.selectedSq[0]},${state.selectedSq[1]}`;
    return state.legalMoves[key] || [];
  }

  function renderBoard() {
    const boardEl = $('#chess-board');
    if (!boardEl || !state.board) return;
    boardEl.innerHTML = '';

    const bottomIsBlack = getBottomColor() === 'b';
    const targets = getSelectedTargets();

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = bottomIsBlack ? 7 - vr : vr;
        const c = bottomIsBlack ? 7 - vc : vc;
        const piece = state.board[r][c];
        const isDark = (r + c) % 2 === 1;

        const sq = document.createElement('button');
        sq.type = 'button';
        sq.className = `chess-sq${isDark ? ' is-dark' : ''}`;
        sq.dataset.r = String(r);
        sq.dataset.c = String(c);

        if (
          state.lastMove &&
          ((state.lastMove.from[0] === r && state.lastMove.from[1] === c) ||
            (state.lastMove.to[0] === r && state.lastMove.to[1] === c))
        ) {
          sq.classList.add('is-last-move');
        }

        if (state.selectedSq && state.selectedSq[0] === r && state.selectedSq[1] === c) {
          sq.classList.add('is-selected');
        }

        if (state.inCheck && state.checkKing && state.checkKing[0] === r && state.checkKing[1] === c) {
          sq.classList.add('is-check');
        }

        const legalTarget = targets.find((t) => t.r === r && t.c === c);
        if (legalTarget) {
          sq.classList.add(legalTarget.capture ? 'is-legal-capture' : 'is-legal-move');
          sq.classList.add('is-clickable');
        } else if (!state.ended && state.yourTurn && piece && piece[0] === state.yourColor) {
          sq.classList.add('is-clickable');
        }

        // Edge coordinates (Chess.com style: rank on leftmost column, file on bottom row)
        if (vc === 0) {
          const rankEl = document.createElement('span');
          rankEl.className = 'chess-coord-rank';
          rankEl.textContent = String(8 - r);
          sq.appendChild(rankEl);
        }
        if (vr === 7) {
          const fileEl = document.createElement('span');
          fileEl.className = 'chess-coord-file';
          fileEl.textContent = FILES[c];
          sq.appendChild(fileEl);
        }

        if (piece) {
          const pieceEl = document.createElement('span');
          pieceEl.className = 'chess-piece';
          pieceEl.innerHTML = pieceSvg(piece);
          sq.appendChild(pieceEl);
        }

        sq.addEventListener('click', () => onSquareClick(r, c));
        boardEl.appendChild(sq);
      }
    }
  }

  function openPromotionPicker(from, to) {
    state.pendingPromo = { from, to };
    const host = $('#chess-promo-choices');
    host.innerHTML = '';
    const pieces = [
      { code: 'Q', label: 'Hậu' },
      { code: 'R', label: 'Xe' },
      { code: 'B', label: 'Tượng' },
      { code: 'N', label: 'Mã' },
    ];
    for (const item of pieces) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chess-promo-btn';
      btn.innerHTML = `${pieceSvg(`${state.yourColor}${item.code}`)}<span>${item.label}</span>`;
      btn.addEventListener('click', () => {
        const pending = state.pendingPromo;
        closePromotionPicker();
        if (pending) sendMove(pending.from, pending.to, item.code);
      });
      host.appendChild(btn);
    }
    $('#chess-promo-overlay').hidden = false;
  }

  function closePromotionPicker() {
    state.pendingPromo = null;
    $('#chess-promo-overlay').hidden = true;
  }

  function sendMove(from, to, promotion = 'Q') {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (!s || !state.matchId || state.ended) return;
    state.selectedSq = null;
    s.emit('chess_move', { matchId: state.matchId, from, to, promotion });
  }

  function onSquareClick(r, c) {
    if (state.view !== 'match' || state.ended || !state.yourTurn) return;

    const targets = getSelectedTargets();
    const matchedTarget = targets.find((t) => t.r === r && t.c === c);
    if (matchedTarget && state.selectedSq) {
      if (matchedTarget.promotion) {
        openPromotionPicker(state.selectedSq, [r, c]);
      } else {
        sendMove(state.selectedSq, [r, c]);
      }
      return;
    }

    const clickedPiece = state.board[r][c];
    if (clickedPiece && clickedPiece[0] === state.yourColor) {
      if (state.selectedSq && state.selectedSq[0] === r && state.selectedSq[1] === c) {
        state.selectedSq = null;
      } else {
        state.selectedSq = [r, c];
      }
      renderBoard();
      return;
    }

    if (state.selectedSq) {
      state.selectedSq = null;
      renderBoard();
    }
  }

  // ---------------- Match State Updates ----------------
  function applyServerState(payload, isStart = false) {
    if (isStart) {
      stopQueueTimer();
      state.view = 'match';
      state.room = null;
      state.flipped = false;
      state.ended = false;
      state.canRematch = false;
      state.rematchPending = false;
      state.incomingRematch = false;
      $('#chess-result-banner').hidden = true;
      $('#chess-draw-offer-bar').hidden = true;
      closePromotionPicker();

      if (!payload.series || (payload.series.self === 0 && payload.series.opponent === 0)) {
        $('#chess-chat-messages').innerHTML = '<p class="caro-chat-empty">Gửi lời chào tới đối thủ của bạn!</p>';
      }
    }

    state.matchId = payload.matchId;
    state.lastMatchId = payload.matchId;
    state.isBot = Boolean(payload.isBot);
    state.yourColor = payload.yourColor;
    state.oppColor = payload.oppColor;
    state.turn = payload.turn;
    state.yourTurn = Boolean(payload.yourTurn);
    state.board = payload.board;
    state.legalMoves = payload.legalMoves || {};
    state.inCheck = Boolean(payload.inCheck);
    state.checkKing = payload.checkKing || null;
    state.lastMove = payload.lastMove || null;
    state.history = payload.history || [];
    state.captured = payload.captured || { w: [], b: [] };
    state.clocks = payload.clocks || { w: 600000, b: 600000 };
    state.clockAnchorAt = Date.now();
    state.series = payload.series || { self: 0, opponent: 0 };
    state.selfInfo = payload.self;
    state.oppInfo = payload.opponent;
    state.selectedSq = null;

    if (!isStart && payload.lastMove) {
      $('#chess-draw-offer-bar').hidden = true;
      playMoveSfx(payload.lastMove, state.inCheck);
    }

    syncView();
    renderBoard();
    renderCapturedAndPlayers();
    renderMoveHistory();
    startClockLoop();
  }

  function describeEndReason(payload) {
    switch (payload.reason) {
      case 'checkmate':
        return payload.outcome === 'win' ? 'Chiếu bí! Bạn đã đánh bại đối thủ.' : 'Chiếu bí! Vua của bạn đã bị chiếu hết.';
      case 'stalemate':
        return 'Hòa cờ do hết nước đi hợp lệ (Stalemate).';
      case 'insufficient_material':
        return 'Hòa cờ do hai bên không đủ lực lượng chiếu bí.';
      case 'fifty_move':
        return 'Hòa cờ theo luật 50 nước đi.';
      case 'repetition':
        return 'Hòa cờ do lặp lại thế cờ 3 lần.';
      case 'draw_agreed':
        return 'Hai bên đã đồng ý hòa.';
      case 'timeout':
        return payload.outcome === 'win' ? 'Đối thủ đã hết thời gian!' : 'Bạn đã hết thời gian thi đấu.';
      case 'resign':
        return payload.outcome === 'win' ? `${payload.opponent.username} đã đầu hàng.` : 'Bạn đã đầu hàng.';
      case 'opponent_left':
        return `${payload.opponent.username} đã rời khỏi ván cờ.`;
      default:
        return 'Ván cờ đã kết thúc.';
    }
  }

  function handleMatchOver(payload) {
    stopClocks();
    closePromotionPicker();
    state.ended = true;
    state.yourTurn = false;
    state.selectedSq = null;
    state.matchId = null;
    state.lastMatchId = payload.matchId;
    state.canRematch = Boolean(payload.canRematch);
    state.rematchPending = false;
    state.incomingRematch = false;
    if (payload.clocks) state.clocks = payload.clocks;
    if (payload.series) state.series = payload.series;

    $('#chess-draw-offer-bar').hidden = true;

    const banner = $('#chess-result-banner');
    banner.classList.remove('is-lose', 'is-draw');
    if (payload.outcome === 'win') {
      $('#chess-result-title').textContent = '★ CHIẾN THẮNG!';
    } else if (payload.outcome === 'lose') {
      banner.classList.add('is-lose');
      $('#chess-result-title').textContent = 'THẤT BẠI!';
    } else {
      banner.classList.add('is-draw');
      $('#chess-result-title').textContent = 'HÒA CỜ!';
    }
    $('#chess-result-desc').textContent = describeEndReason(payload);

    const notice = $('#chess-rematch-notice');
    notice.hidden = true;
    notice.textContent = '';

    const rematchBtn = $('#chess-btn-rematch');
    rematchBtn.hidden = !state.canRematch;
    rematchBtn.disabled = false;
    rematchBtn.textContent = state.isBot ? 'Chơi ván mới với AI' : 'Tái đấu (đổi quân)';

    banner.hidden = false;
    playEndSfx(payload.outcome);
    renderBoard();
    renderCapturedAndPlayers();
    renderClockDisplays();

    if (!payload.isBot && payload.self && !payload.self.isGuest && cfg.onStatsUpdated) {
      cfg.onStatsUpdated({
        chessWins: payload.self.chessWins,
        chessLosses: payload.self.chessLosses,
        chessDraws: payload.self.chessDraws,
      });
    }
    updateMyRecordHeader();
  }

  // ---------------- Chat ----------------
  function appendChat({ from, username, text, ts }) {
    const box = $('#chess-chat-messages');
    if (!box || !text) return;
    const empty = box.querySelector('.caro-chat-empty');
    if (empty) empty.remove();

    const isYou = from === 'you';
    const row = document.createElement('div');
    row.className = `chat-msg-row${isYou ? ' is-you' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';
    const author = document.createElement('span');
    author.className = 'chat-msg-author';
    author.textContent = isYou ? 'Bạn' : username;
    const d = ts ? new Date(ts) : new Date();
    const time = document.createElement('span');
    time.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    meta.append(author, time);

    const bubble = document.createElement('div');
    bubble.className = 'chat-msg-bubble';
    bubble.textContent = text;

    row.append(meta, bubble);
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  // ---------------- Socket Binding ----------------
  function bindSocket(socket) {
    if (!socket || boundSocket === socket) return;
    boundSocket = socket;

    socket.on('chess_queue_joined', ({ minutes }) => {
      state.view = 'searching';
      state.queueMins = minutes;
      $('#chess-queue-label').textContent = `ĐANG TÌM ĐỐI THỦ CỜ VUA · ${minutes} PHÚT`;
      startQueueTimer();
      syncView();
    });

    socket.on('chess_queue_left', () => {
      if (state.view === 'searching') returnToLobby();
    });

    socket.on('chess_room_state', (roomData) => {
      state.view = 'room';
      state.room = roomData;
      renderRoom();
      syncView();
    });

    socket.on('chess_room_closed', ({ message }) => {
      state.room = null;
      if (state.view === 'room') returnToLobby();
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('chess_notice', ({ message }) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('chess_error', ({ message }) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('chess_match_start', (payload) => applyServerState(payload, true));
    socket.on('chess_state_update', (payload) => {
      if (!state.matchId || payload.matchId !== state.matchId) return;
      applyServerState(payload, false);
    });
    socket.on('chess_match_over', (payload) => handleMatchOver(payload));

    socket.on('chess_draw_offered', ({ matchId, fromUsername }) => {
      if (!state.matchId || state.matchId !== matchId || state.ended) return;
      $('#chess-draw-offer-text').textContent = `${fromUsername} đề nghị hòa ván cờ này.`;
      $('#chess-draw-offer-bar').hidden = false;
    });

    socket.on('chess_chat', (payload) => {
      if (state.view === 'match') appendChat(payload);
    });

    socket.on('chess_rematch_waiting', ({ opponent }) => {
      state.rematchPending = true;
      const btn = $('#chess-btn-rematch');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang chờ đối thủ...';
      }
      if (cfg.toast) cfg.toast(`Đã gửi lời mời tái đấu tới ${opponent || 'đối thủ'}!`);
    });

    socket.on('chess_rematch_invite', ({ matchId, fromUsername }) => {
      if (state.lastMatchId !== matchId) return;
      state.incomingRematch = true;
      const notice = $('#chess-rematch-notice');
      if (notice) {
        notice.textContent = `${fromUsername} muốn tái đấu! Bấm "Chấp nhận tái đấu" để vào ván mới.`;
        notice.hidden = false;
      }
      const btn = $('#chess-btn-rematch');
      if (btn) {
        btn.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Chấp nhận tái đấu';
      }
    });

    socket.on('chess_rematch_declined', ({ byUsername }) => {
      state.rematchPending = false;
      const btn = $('#chess-btn-rematch');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Tái đấu (đổi quân)';
      }
      if (cfg.toast) cfg.toast(`${byUsername || 'Đối thủ'} đã từ chối tái đấu.`);
    });

    socket.on('chess_rematch_unavailable', ({ message }) => {
      state.canRematch = false;
      state.rematchPending = false;
      state.incomingRematch = false;
      $('#chess-btn-rematch').hidden = true;
      $('#chess-rematch-notice').hidden = true;
      if (message && cfg.toast) cfg.toast(message);
    });
  }

  function requireSocket() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (!s || !s.connected) {
      if (cfg.toast) cfg.toast('Chưa kết nối được máy chủ. Vui lòng thử lại sau vài giây.');
      return null;
    }
    bindSocket(s);
    return s;
  }

  function copyRoomCode() {
    const code = state.room && state.room.code;
    if (!code) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(
        () => cfg.toast && cfg.toast(`Đã sao chép mã phòng Cờ Vua: ${code}`),
        () => cfg.toast && cfg.toast(`Mã phòng Cờ Vua: ${code}`)
      );
    } else if (cfg.toast) {
      cfg.toast(`Mã phòng Cờ Vua: ${code}`);
    }
  }

  function bindControls() {
    $$('#chess-time-picker .chess-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedMins = Number(btn.dataset.chessMins) || 10;
        $$('#chess-time-picker .chess-chip').forEach((b) => {
          b.classList.toggle('active', Number(b.dataset.chessMins) === state.selectedMins);
        });
      });
    });

    $$('#chess-ai-diff-picker .chess-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.aiDifficulty = btn.dataset.aiDiff || 'medium';
        $$('#chess-ai-diff-picker .chess-chip').forEach((b) => {
          b.classList.toggle('active', b.dataset.aiDiff === state.aiDifficulty);
        });
      });
    });

    $$('#chess-ai-color-picker .chess-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.aiColor = btn.dataset.aiColor === 'b' ? 'b' : 'w';
        $$('#chess-ai-color-picker .chess-chip').forEach((b) => {
          b.classList.toggle('active', b.dataset.aiColor === state.aiColor);
        });
      });
    });

    $('#chess-btn-queue').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('chess_join_queue', { minutes: state.selectedMins });
    });

    $('#chess-btn-cancel-queue').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('chess_leave_queue');
      returnToLobby();
    });

    $('#chess-btn-create').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('chess_create_room', { minutes: state.selectedMins });
    });

    $('#chess-join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = ($('#chess-code-input').value || '').trim().toUpperCase();
      if (!code) {
        if (cfg.toast) cfg.toast('Vui lòng nhập mã phòng gồm 5 ký tự.');
        return;
      }
      const s = requireSocket();
      if (!s) return;
      s.emit('chess_join_room', { code });
    });

    $('#chess-btn-play-ai').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('chess_play_ai', { difficulty: state.aiDifficulty, playerColor: state.aiColor });
    });

    $('#chess-room-code').addEventListener('click', copyRoomCode);
    $('#chess-btn-copy-code').addEventListener('click', copyRoomCode);

    $$('#chess-room-time-switch .g2048-room-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!state.room || !state.room.isHost) return;
        const s = requireSocket();
        if (!s) return;
        s.emit('chess_set_time', { minutes: Number(btn.dataset.roomMins) });
      });
    });

    $('#chess-room-kick').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('chess_kick_guest');
    });

    $('#chess-btn-leave-room').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('chess_leave_room');
      returnToLobby();
    });

    $('#chess-btn-start-room').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('chess_start_room');
    });

    // Match actions
    $('#chess-btn-flip').addEventListener('click', () => {
      state.flipped = !state.flipped;
      renderBoard();
      renderCapturedAndPlayers();
      renderClockDisplays();
    });

    $('#chess-btn-offer-draw').addEventListener('click', () => {
      if (!state.matchId || state.ended || state.isBot) return;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('chess_offer_draw', { matchId: state.matchId });
    });

    $('#chess-btn-accept-draw').addEventListener('click', () => {
      $('#chess-draw-offer-bar').hidden = true;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s && state.matchId) s.emit('chess_respond_draw', { matchId: state.matchId, accept: true });
    });

    $('#chess-btn-decline-draw').addEventListener('click', () => {
      $('#chess-draw-offer-bar').hidden = true;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s && state.matchId) s.emit('chess_respond_draw', { matchId: state.matchId, accept: false });
    });

    $('#chess-btn-resign').addEventListener('click', () => {
      if (!state.matchId || state.ended) return;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('chess_resign', { matchId: state.matchId });
    });

    $('#chess-promo-cancel').addEventListener('click', closePromotionPicker);

    $('#chess-btn-rematch').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      if (state.isBot) {
        s.emit('chess_play_ai', { difficulty: state.aiDifficulty, playerColor: state.aiColor });
        return;
      }
      if (!state.lastMatchId || state.rematchPending) return;
      if (state.incomingRematch) {
        s.emit('chess_respond_rematch', { matchId: state.lastMatchId, accept: true });
      } else {
        s.emit('chess_request_rematch', { matchId: state.lastMatchId });
      }
    });

    $('#chess-btn-back-lobby').addEventListener('click', returnToLobby);

    // Chat with Vietnamese IME safety
    let composing = false;
    const chatInput = $('#chess-chat-input');
    chatInput.addEventListener('compositionstart', () => { composing = true; });
    chatInput.addEventListener('compositionend', () => { composing = false; });

    $('#chess-chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (composing || !state.matchId || state.ended || state.isBot) return;
      const text = chatInput.value.normalize('NFC').trim();
      if (!text) return;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('chess_chat', { matchId: state.matchId, text });
      chatInput.value = '';
      chatInput.focus();
    });
  }

  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;
    bindControls();
    syncView();
    updateMyRecordHeader();
  }

  function onEnter() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (s) bindSocket(s);
    syncView();
    updateMyRecordHeader();
  }

  function onLeave() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (state.view === 'room' && s) {
      s.emit('chess_leave_room');
      returnToLobby();
    } else if (state.view === 'searching' && s) {
      s.emit('chess_leave_queue');
      returnToLobby();
    } else if (state.view === 'match' && state.isBot) {
      if (s && state.matchId && !state.ended) s.emit('chess_resign', { matchId: state.matchId });
      returnToLobby();
    }
  }

  function isInActiveMatch() {
    return state.view === 'match' && !state.ended && !state.isBot;
  }

  window.DrakenChess = {
    init,
    onEnter,
    onLeave,
    bindSocket,
    isInActiveMatch,
    updateMyRecordHeader,
  };
})();
