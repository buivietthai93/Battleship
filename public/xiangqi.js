(() => {
  const STORAGE_SOUND = 'dg_xiangqi_sound_v1';
  const STORAGE_RECONNECT = 'dg_xiangqi_reconnect_v1';

  // Logical Canvas Geometry (9x10 grid with mahogany frame & honey wood surface)
  const VB_W = 600;
  const VB_H = 664;
  const FRAME_T = 22;
  const PAD_X = 60;
  const PAD_Y = 62;
  const STEP = 60;
  const PIECE_R = 26.5;
  const SLIDE_DURATION_MS = 210;
  const HANZI_FONT = "700 30px 'KaiTi', 'DFKai-SB', 'STKaiti', 'Noto Serif TC', 'Songti TC', Georgia, serif";

  const HANZI = {
    rK: '帥', rA: '仕', rE: '相', rH: '傌', rR: '俥', rC: '炮', rP: '兵',
    bK: '將', bA: '士', bE: '象', bH: '馬', bR: '車', bC: '砲', bP: '卒',
  };

  const PIECE_ORDER = { R: 0, C: 1, H: 2, E: 3, A: 4, P: 5, K: 6 };

  const CANNON_MARKS = [[2, 1], [2, 7], [7, 1], [7, 7]];
  const PAWN_MARKS = [
    [3, 0], [3, 2], [3, 4], [3, 6], [3, 8],
    [6, 0], [6, 2], [6, 4], [6, 6], [6, 8],
  ];

  let cfg = {
    toast: () => {},
    renderAvatarElement: null,
    confirmSurrender: null,
    getSocket: () => null,
    getAccount: () => ({ username: null, isGuest: true, xiangqiWins: 0, xiangqiLosses: 0, xiangqiDraws: 0 }),
    onStatsUpdated: () => {},
  };

  let initialized = false;
  let boundSocket = null;
  let audioCtx = null;
  let soundEnabled = true;
  let animRafId = null;
  let slideAnim = null; // { from: [r,c], to: [r,c], startedAt }
  try {
    soundEnabled = localStorage.getItem(STORAGE_SOUND) !== 'off';
  } catch {}

  const state = {
    view: 'lobby', // 'lobby' | 'searching' | 'room' | 'match'
    selectedMins: 10,
    aiDifficulty: 'medium',
    aiColor: 'r',
    room: null,
    queueMins: 10,
    queueStartedAt: 0,
    queueTimerId: null,

    // Active match
    matchId: null,
    lastMatchId: null,
    reconnectToken: null,
    isBot: false,
    matchMinutes: 10,
    yourColor: 'r',
    oppColor: 'b',
    flipped: false,
    turn: 'r',
    yourTurn: false,
    board: null,
    legalMoves: {},
    inCheck: false,
    checkGeneral: null,
    lastMove: null,
    animateMove: null,
    history: [],
    captured: { r: [], b: [] },
    clocks: { r: 600000, b: 600000 },
    clockAnchorAt: 0,
    clockTimerId: null,
    canUndo: false,
    opponentOnline: true,
    selectedSq: null, // [r, c]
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

  // ---------------- Reconnect Persistence ----------------
  function saveReconnectInfo(matchId, token) {
    try {
      if (matchId && token) {
        sessionStorage.setItem(STORAGE_RECONNECT, JSON.stringify({ matchId, token }));
      }
    } catch {}
  }

  function loadReconnectInfo() {
    try {
      const raw = sessionStorage.getItem(STORAGE_RECONNECT);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearReconnectInfo() {
    try {
      sessionStorage.removeItem(STORAGE_RECONNECT);
    } catch {}
  }

  // ---------------- Format Helpers ----------------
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

  // ---------------- Procedural Wooden Sound Effects ----------------
  function getAudioCtx() {
    if (!soundEnabled) return null;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch {
      return null;
    }
  }

  function playWoodClack(isCapture = false) {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      // Crisp wooden percussive click (bandpass noise burst + warm hollow wood resonance)
      const dur = isCapture ? 0.085 : 0.055;
      const sampleRate = ctx.sampleRate;
      const buffer = ctx.createBuffer(1, Math.floor(sampleRate * dur), sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const env = Math.exp(-i / (sampleRate * (isCapture ? 0.016 : 0.01)));
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(isCapture ? 950 : 1280, now);
      filter.Q.setValueAtTime(2.6, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(isCapture ? 0.42 : 0.3, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(now);

      // Warm wood body thud
      const osc = ctx.createOscillator();
      const oGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isCapture ? 260 : 340, now);
      osc.frequency.exponentialRampToValueAtTime(isCapture ? 95 : 135, now + 0.065);
      oGain.gain.setValueAtTime(isCapture ? 0.22 : 0.14, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.connect(oGain);
      oGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.08);
    } catch {}
  }

  function playCheckSfx() {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [587.33, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.001, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.08 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.24);
      });
    } catch {}
  }

  function playEndSfx(outcome) {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const notes = outcome === 'win'
        ? [523.25, 659.25, 783.99, 1046.5]
        : outcome === 'lose'
          ? [329.63, 277.18, 220]
          : [440, 493.88];
      notes.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + idx * 0.09);
        gain.gain.setValueAtTime(0.001, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.09 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.26);
      });
    } catch {}
  }

  function syncSoundButton() {
    const btn = $('#xq-btn-sound');
    if (btn) btn.textContent = soundEnabled ? '🔊 Âm thanh' : '🔇 Tắt tiếng';
  }

  // ---------------- View & Clock Helpers ----------------
  function syncView() {
    $('#xq-view-lobby').hidden = state.view !== 'lobby';
    $('#xq-view-searching').hidden = state.view !== 'searching';
    $('#xq-view-room').hidden = state.view !== 'room';
    $('#xq-view-match').hidden = state.view !== 'match';
    const screen = $('#screen-xiangqi');
    if (screen) screen.classList.toggle('xq-in-match', state.view === 'match');
  }

  function updateMyRecordHeader() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    const w = Number(acc.xiangqiWins) || 0;
    const d = Number(acc.xiangqiDraws) || 0;
    const l = Number(acc.xiangqiLosses) || 0;
    const el = $('#xq-my-record');
    if (el) el.textContent = `${w}T · ${d}H · ${l}B`;
  }

  function stopQueueTimer() {
    clearInterval(state.queueTimerId);
    state.queueTimerId = null;
  }

  function startQueueTimer() {
    stopQueueTimer();
    state.queueStartedAt = Date.now();
    $('#xq-queue-timer').textContent = '00:00';
    state.queueTimerId = setInterval(() => {
      $('#xq-queue-timer').textContent = formatMMSS(Date.now() - state.queueStartedAt);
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
    return getBottomColor() === 'r' ? 'b' : 'r';
  }

  function renderClockDisplays() {
    const topColor = getTopColor();
    const botColor = getBottomColor();
    const topEl = $('#xq-top-clock');
    const botEl = $('#xq-bottom-clock');
    const topStateEl = $('#xq-top-clock-state');
    const botStateEl = $('#xq-bottom-clock-state');
    if (!topEl || !botEl) return;

    if (state.isBot) {
      topEl.textContent = '∞';
      botEl.textContent = '∞';
      topEl.classList.remove('is-active', 'is-low');
      botEl.classList.remove('is-active', 'is-low');
      if (topStateEl) {
        topStateEl.textContent = 'Không giới hạn';
        topStateEl.className = 'xq-clock-state';
      }
      if (botStateEl) {
        botStateEl.textContent = 'Không giới hạn';
        botStateEl.className = 'xq-clock-state';
      }
      return;
    }

    const elapsed = !state.ended && state.clockAnchorAt ? Math.max(0, Date.now() - state.clockAnchorAt) : 0;
    const live = {
      r: state.turn === 'r' ? Math.max(0, state.clocks.r - elapsed) : state.clocks.r,
      b: state.turn === 'b' ? Math.max(0, state.clocks.b - elapsed) : state.clocks.b,
    };

    const topMs = live[topColor];
    const botMs = live[botColor];
    const topActive = !state.ended && state.turn === topColor;
    const botActive = !state.ended && state.turn === botColor;

    topEl.textContent = formatClock(topMs);
    botEl.textContent = formatClock(botMs);

    topEl.classList.toggle('is-active', topActive);
    botEl.classList.toggle('is-active', botActive);
    topEl.classList.toggle('is-low', topActive && topMs <= 20000);
    botEl.classList.toggle('is-low', botActive && botMs <= 20000);

    if (topStateEl) {
      topStateEl.textContent = state.ended ? 'Đã dừng' : (topActive ? '● Đang đếm' : '⏸ Chờ lượt');
      topStateEl.className = `xq-clock-state${topActive ? ' is-running' : ''}`;
    }
    if (botStateEl) {
      botStateEl.textContent = state.ended ? 'Đã dừng' : (botActive ? '● Đang đếm' : '⏸ Chờ lượt');
      botStateEl.className = `xq-clock-state${botActive ? ' is-running' : ''}`;
    }
  }

  function startClockLoop() {
    stopClocks();
    renderClockDisplays();
    if (state.isBot || state.ended) return;
    state.clockTimerId = setInterval(renderClockDisplays, 100);
  }

  function triggerCheckAlert() {
    const wrap = $('#xq-board-wrap');
    if (wrap) {
      wrap.classList.remove('is-shaking');
      void wrap.offsetWidth;
      wrap.classList.add('is-shaking');
      setTimeout(() => wrap.classList.remove('is-shaking'), 460);

      const old = wrap.querySelector('.xq-check-toast');
      if (old) old.remove();
      const banner = document.createElement('div');
      banner.className = 'xq-check-toast';
      banner.textContent = 'CHIẾU TƯỚNG!';
      wrap.appendChild(banner);
      setTimeout(() => {
        if (banner.parentNode) banner.remove();
      }, 1500);
    }
    playCheckSfx();
  }

  function returnToLobby() {
    stopQueueTimer();
    stopClocks();
    clearReconnectInfo();
    state.view = 'lobby';
    state.room = null;
    state.matchId = null;
    state.reconnectToken = null;
    state.ended = false;
    state.selectedSq = null;
    state.animateMove = null;
    $('#xq-result-banner').hidden = true;
    $('#xq-draw-offer-bar').hidden = true;
    syncView();
    updateMyRecordHeader();
    try { window.scrollTo(0, 0); } catch {}
  }

  // ---------------- Classic Wooden High-DPI Canvas Board ----------------
  function boardToView(r, c) {
    const bottomIsBlack = getBottomColor() === 'b';
    const vr = bottomIsBlack ? 9 - r : r;
    const vc = bottomIsBlack ? 8 - c : c;
    return {
      x: PAD_X + vc * STEP,
      y: PAD_Y + vr * STEP,
    };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawCornerMarksCanvas(ctx, r, c) {
    const cx = PAD_X + c * STEP;
    const cy = PAD_Y + r * STEP;
    const gap = 5;
    const len = 10;
    ctx.beginPath();
    if (c > 0) {
      ctx.moveTo(cx - gap - len, cy - gap);
      ctx.lineTo(cx - gap, cy - gap);
      ctx.lineTo(cx - gap, cy - gap - len);

      ctx.moveTo(cx - gap - len, cy + gap);
      ctx.lineTo(cx - gap, cy + gap);
      ctx.lineTo(cx - gap, cy + gap + len);
    }
    if (c < 8) {
      ctx.moveTo(cx + gap + len, cy - gap);
      ctx.lineTo(cx + gap, cy - gap);
      ctx.lineTo(cx + gap, cy - gap - len);

      ctx.moveTo(cx + gap + len, cy + gap);
      ctx.lineTo(cx + gap, cy + gap);
      ctx.lineTo(cx + gap, cy + gap + len);
    }
    ctx.stroke();
  }

  function drawBracketMarkerCanvas(ctx, x, y, color, radius = 29.5) {
    const r = radius;
    const arm = 9;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x - r, y - r + arm); ctx.lineTo(x - r, y - r); ctx.lineTo(x - r + arm, y - r);
    ctx.moveTo(x + r - arm, y - r); ctx.lineTo(x + r, y - r); ctx.lineTo(x + r, y - r + arm);
    ctx.moveTo(x - r, y + r - arm); ctx.lineTo(x - r, y + r); ctx.lineTo(x - r + arm, y + r);
    ctx.moveTo(x + r - arm, y + r); ctx.lineTo(x + r, y + r); ctx.lineTo(x + r, y + r - arm);
    ctx.stroke();
    ctx.restore();
  }

  function drawWoodBoardBase(ctx) {
    // 1. Thick Mahogany Outer Frame (#6B3418 -> #9C522B)
    const frameGrad = ctx.createLinearGradient(0, 0, VB_W, VB_H);
    frameGrad.addColorStop(0, '#8E4823');
    frameGrad.addColorStop(0.35, '#9C522B');
    frameGrad.addColorStop(0.7, '#6B3418');
    frameGrad.addColorStop(1, '#52240E');
    roundRectPath(ctx, 0, 0, VB_W, VB_H, 16);
    ctx.fillStyle = frameGrad;
    ctx.fill();

    // Subtle mahogany wood grain lines on frame
    ctx.save();
    roundRectPath(ctx, 0, 0, VB_W, VB_H, 16);
    ctx.clip();
    ctx.strokeStyle = 'rgba(35, 12, 4, 0.22)';
    ctx.lineWidth = 1.4;
    for (let y = 8; y < VB_H; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= VB_W; x += 48) {
        ctx.quadraticCurveTo(x + 24, y + ((y % 32 === 0) ? 3 : -3), x + 48, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Outer highlight & recessed dark inner bevel
    roundRectPath(ctx, 2, 2, VB_W - 4, VB_H - 4, 14);
    ctx.strokeStyle = 'rgba(255, 206, 152, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    roundRectPath(ctx, FRAME_T - 2, FRAME_T - 2, VB_W - (FRAME_T - 2) * 2, VB_H - (FRAME_T - 2) * 2, 7);
    ctx.fillStyle = '#3F1B0A';
    ctx.fill();

    // 2. Warm Honey Wood Playfield Surface (#F4BC5E -> #E5A443)
    const woodGrad = ctx.createLinearGradient(FRAME_T, FRAME_T, VB_W - FRAME_T, VB_H - FRAME_T);
    woodGrad.addColorStop(0, '#F6C468');
    woodGrad.addColorStop(0.38, '#F2B958');
    woodGrad.addColorStop(0.72, '#E8A846');
    woodGrad.addColorStop(1, '#E39F3E');
    roundRectPath(ctx, FRAME_T, FRAME_T, VB_W - FRAME_T * 2, VB_H - FRAME_T * 2, 5);
    ctx.fillStyle = woodGrad;
    ctx.fill();

    // Natural vertical wood grain streaks
    ctx.save();
    roundRectPath(ctx, FRAME_T, FRAME_T, VB_W - FRAME_T * 2, VB_H - FRAME_T * 2, 5);
    ctx.clip();
    for (let x = FRAME_T + 6; x < VB_W - FRAME_T; x += 13) {
      ctx.beginPath();
      const sway = ((x * 7) % 5) - 2;
      ctx.moveTo(x, FRAME_T);
      ctx.bezierCurveTo(x + sway, VB_H * 0.33, x - sway, VB_H * 0.66, x + sway * 0.5, VB_H - FRAME_T);
      ctx.strokeStyle = (x % 2 === 0) ? 'rgba(130, 68, 16, 0.08)' : 'rgba(255, 240, 195, 0.14)';
      ctx.lineWidth = (x % 3 === 0) ? 2.4 : 1.3;
      ctx.stroke();
    }
    ctx.restore();

    roundRectPath(ctx, FRAME_T + 0.75, FRAME_T + 0.75, VB_W - FRAME_T * 2 - 1.5, VB_H - FRAME_T * 2 - 1.5, 4.5);
    ctx.strokeStyle = 'rgba(80, 36, 10, 0.34)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 3. Sharp Grid Lines (#2B180B)
    const leftX = PAD_X;
    const rightX = PAD_X + 8 * STEP;
    const topY = PAD_Y;
    const botY = PAD_Y + 9 * STEP;
    const riverTopY = PAD_Y + 4 * STEP;
    const riverBotY = PAD_Y + 5 * STEP;

    ctx.strokeStyle = '#2B180B';
    ctx.lineCap = 'square';

    // Outer double border
    ctx.lineWidth = 2.4;
    ctx.strokeRect(leftX - 7, topY - 7, (rightX - leftX) + 14, (botY - topY) + 14);

    // 10 horizontal lines
    for (let r = 0; r < 10; r++) {
      const y = PAD_Y + r * STEP;
      ctx.lineWidth = (r === 0 || r === 9) ? 1.85 : 1.45;
      ctx.beginPath();
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
      ctx.stroke();
    }

    // 9 vertical lines (river strip stays clean uninterrupted honey wood)
    for (let c = 0; c < 9; c++) {
      const x = PAD_X + c * STEP;
      if (c === 0 || c === 8) {
        ctx.lineWidth = 1.85;
        ctx.beginPath();
        ctx.moveTo(x, topY);
        ctx.lineTo(x, botY);
        ctx.stroke();
      } else {
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.moveTo(x, topY);
        ctx.lineTo(x, riverTopY);
        ctx.moveTo(x, riverBotY);
        ctx.lineTo(x, botY);
        ctx.stroke();
      }
    }

    // Palace X diagonals (top & bottom)
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(PAD_X + 3 * STEP, PAD_Y);
    ctx.lineTo(PAD_X + 5 * STEP, PAD_Y + 2 * STEP);
    ctx.moveTo(PAD_X + 5 * STEP, PAD_Y);
    ctx.lineTo(PAD_X + 3 * STEP, PAD_Y + 2 * STEP);

    ctx.moveTo(PAD_X + 3 * STEP, PAD_Y + 7 * STEP);
    ctx.lineTo(PAD_X + 5 * STEP, PAD_Y + 9 * STEP);
    ctx.moveTo(PAD_X + 5 * STEP, PAD_Y + 7 * STEP);
    ctx.lineTo(PAD_X + 3 * STEP, PAD_Y + 9 * STEP);
    ctx.stroke();

    // Cannon & Pawn intersection L-marks
    ctx.lineWidth = 1.45;
    for (const [r, c] of CANNON_MARKS) drawCornerMarksCanvas(ctx, r, c);
    for (const [r, c] of PAWN_MARKS) drawCornerMarksCanvas(ctx, r, c);
  }

  function drawPieceCanvas(ctx, x, y, code, isSelected) {
    const isRed = code[0] === 'r';
    const inkColor = isRed ? '#C81010' : '#111111';
    const scale = isSelected ? 1.09 : 1;

    ctx.save();
    ctx.translate(x, y);
    if (scale !== 1) ctx.scale(scale, scale);

    // Selected golden/orange halo glow
    if (isSelected) {
      ctx.beginPath();
      ctx.arc(0, 0, PIECE_R + 4.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 166, 0, 0.28)';
      ctx.fill();
      ctx.strokeStyle = '#FF9500';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Wooden disc 3D edge + soft drop shadow underneath (never tints piece interior!)
    ctx.save();
    ctx.shadowColor = 'rgba(28, 12, 3, 0.44)';
    ctx.shadowBlur = 5.5;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    ctx.arc(0, 1.8, PIECE_R, 0, Math.PI * 2);
    ctx.fillStyle = '#9E783B';
    ctx.fill();
    ctx.restore();

    // Bright, clean cream-ivory piece face (#FDF5D6 -> #F6E6A8 -> #E8D186)
    const faceGrad = ctx.createRadialGradient(-PIECE_R * 0.25, -PIECE_R * 0.28, PIECE_R * 0.1, 0, 0, PIECE_R);
    faceGrad.addColorStop(0, '#FFF8DC');
    faceGrad.addColorStop(0.62, '#F7E7AA');
    faceGrad.addColorStop(1, '#E6CD82');

    ctx.beginPath();
    ctx.arc(0, 0, PIECE_R, 0, Math.PI * 2);
    ctx.fillStyle = faceGrad;
    ctx.fill();

    // Crisp outer dark border ring (Ring 1)
    ctx.strokeStyle = '#2B1608';
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // Crisp inner thin ring matching piece color (Ring 2 — Double Ring style)
    ctx.beginPath();
    ctx.arc(0, 0, PIECE_R - 4.3, 0, Math.PI * 2);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 1.45;
    ctx.stroke();

    // Bold calligraphic Hanzi character with high contrast against bright cream face
    ctx.font = HANZI_FONT;
    ctx.fillStyle = inkColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(HANZI[code] || code, 0, 1.5);

    ctx.restore();
  }

  function bindCanvasEvents() {
    const canvas = $('#xq-board-canvas');
    if (!canvas || canvas.dataset.bound) return;
    canvas.dataset.bound = 'true';

    canvas.addEventListener('click', (e) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const sx = ((e.clientX - rect.left) / rect.width) * VB_W;
      const sy = ((e.clientY - rect.top) / rect.height) * VB_H;

      const vc = Math.round((sx - PAD_X) / STEP);
      const vr = Math.round((sy - PAD_Y) / STEP);
      if (vr < 0 || vr > 9 || vc < 0 || vc > 8) return;

      const dist = Math.hypot(sx - (PAD_X + vc * STEP), sy - (PAD_Y + vr * STEP));
      if (dist > STEP * 0.54) return;

      const bottomIsBlack = getBottomColor() === 'b';
      const r = bottomIsBlack ? 9 - vr : vr;
      const c = bottomIsBlack ? 8 - vc : vc;
      onIntersectionClick(r, c);
    });
  }

  function getSelectedTargets() {
    if (!state.selectedSq) return [];
    const key = `${state.selectedSq[0]},${state.selectedSq[1]}`;
    return state.legalMoves[key] || [];
  }

  function renderBoardFrame(nowTs = performance.now()) {
    bindCanvasEvents();
    const canvas = $('#xq-board-canvas');
    if (!canvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const targetW = Math.round(VB_W * dpr);
    const targetH = Math.round(VB_H * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, VB_W, VB_H);

    // 1. Classic Mahogany & Honey Wood Board + Grid
    drawWoodBoardBase(ctx);

    const wrap = $('#xq-board-wrap');
    if (wrap) {
      wrap.classList.toggle('is-in-check', Boolean(state.inCheck && !state.ended));
    }

    if (!state.board) {
      ctx.restore();
      return;
    }

    // 2. Last move markers (from & to)
    if (state.lastMove && state.lastMove.from && state.lastMove.to) {
      const fromPt = boardToView(state.lastMove.from[0], state.lastMove.from[1]);
      const toPt = boardToView(state.lastMove.to[0], state.lastMove.to[1]);

      ctx.save();
      ctx.beginPath();
      ctx.arc(fromPt.x, fromPt.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(180, 83, 9, 0.25)';
      ctx.fill();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#9A3412';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      drawBracketMarkerCanvas(ctx, toPt.x, toPt.y, '#B45309', 29.5);
    }

    // 3. Checked General Halo
    if (state.inCheck && state.checkGeneral) {
      const ckPt = boardToView(state.checkGeneral[0], state.checkGeneral[1]);
      ctx.save();
      ctx.beginPath();
      ctx.arc(ckPt.x, ckPt.y, PIECE_R + 5.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(220, 38, 38, 0.24)';
      ctx.fill();
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Pieces (draw stationary pieces first, then sliding piece on top!)
    let slidingEntry = null;
    let slideProgress = 1;
    if (slideAnim) {
      slideProgress = Math.min(1, Math.max(0, (nowTs - slideAnim.startedAt) / SLIDE_DURATION_MS));
      if (slideProgress >= 1) {
        slideAnim = null;
      }
    }

    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const code = state.board[r][c];
        if (!code) continue;

        if (slideAnim && slideAnim.to[0] === r && slideAnim.to[1] === c) {
          slidingEntry = { r, c, code };
          continue;
        }

        const pt = boardToView(r, c);
        const isSelected = Boolean(state.selectedSq && state.selectedSq[0] === r && state.selectedSq[1] === c);
        drawPieceCanvas(ctx, pt.x, pt.y, code, isSelected);
      }
    }

    if (slidingEntry && slideAnim) {
      const eased = 1 - Math.pow(1 - slideProgress, 3);
      const fromPt = boardToView(slideAnim.from[0], slideAnim.from[1]);
      const toPt = boardToView(slidingEntry.r, slidingEntry.c);
      const curX = fromPt.x + (toPt.x - fromPt.x) * eased;
      const curY = fromPt.y + (toPt.y - fromPt.y) * eased;
      drawPieceCanvas(ctx, curX, curY, slidingEntry.code, false);
    }

    // 5. Legal move dots & capture target rings
    const targets = getSelectedTargets();
    for (const t of targets) {
      const pt = boardToView(t.r, t.c);
      ctx.save();
      if (t.capture) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, PIECE_R + 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(220, 38, 38, 0.14)';
        ctx.fill();
        ctx.setLineDash([7, 4]);
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 3.2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 9.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(22, 163, 74, 0.88)';
        ctx.fill();
        ctx.strokeStyle = '#FFFBEB';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();

    if (slideAnim && slideProgress < 1) {
      animRafId = requestAnimationFrame(renderBoardFrame);
    }
  }

  function renderBoard() {
    if (animRafId) {
      cancelAnimationFrame(animRafId);
      animRafId = null;
    }
    if (state.animateMove && state.animateMove.from && state.animateMove.to) {
      slideAnim = {
        from: state.animateMove.from,
        to: state.animateMove.to,
        startedAt: performance.now(),
      };
      state.animateMove = null;
    } else {
      slideAnim = null;
    }
    renderBoardFrame(performance.now());
  }

  // ---------------- Interaction ----------------
  function onIntersectionClick(r, c) {
    if (state.view !== 'match' || state.ended || !state.yourTurn || !state.board) return;

    const piece = state.board[r][c];
    const targets = getSelectedTargets();
    const matched = targets.find((t) => t.r === r && t.c === c);

    if (matched && state.selectedSq) {
      const from = state.selectedSq;
      state.selectedSq = null;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s && state.matchId) {
        s.emit('xiangqi_move', { matchId: state.matchId, from, to: [r, c] });
      }
      renderBoard();
      return;
    }

    if (piece && piece[0] === state.yourColor) {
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

  // ---------------- Players, Captured & Move History ----------------
  function renderCapturedAndPlayers() {
    const topColor = getTopColor();
    const botColor = getBottomColor();
    const topInfo = topColor === state.yourColor ? state.selfInfo : state.oppInfo;
    const botInfo = botColor === state.yourColor ? state.selfInfo : state.oppInfo;

    if (topInfo) {
      $('#xq-top-name').textContent = topInfo.username;
      if (cfg.renderAvatarElement) cfg.renderAvatarElement($('#xq-top-avatar'), topInfo.avatar, topInfo.username);
    }
    if (botInfo) {
      $('#xq-bottom-name').textContent = botInfo.username;
      if (cfg.renderAvatarElement) cfg.renderAvatarElement($('#xq-bottom-avatar'), botInfo.avatar, botInfo.username);
    }

    const topTag = $('#xq-top-color');
    const botTag = $('#xq-bottom-color');
    topTag.textContent = topColor === 'r' ? 'ĐỎ' : 'ĐEN';
    topTag.className = `xq-side-tag ${topColor === 'r' ? 'is-red' : 'is-black'}`;
    botTag.textContent = botColor === 'r' ? 'ĐỎ' : 'ĐEN';
    botTag.className = `xq-side-tag ${botColor === 'r' ? 'is-red' : 'is-black'}`;

    const topOffline = $('#xq-top-offline');
    if (topOffline) {
      const isOppTop = topColor === state.oppColor;
      topOffline.hidden = !isOppTop || state.isBot || state.opponentOnline || state.ended;
    }

    $('#xq-strip-top').classList.toggle('is-active', !state.ended && state.turn === topColor);
    $('#xq-strip-bottom').classList.toggle('is-active', !state.ended && state.turn === botColor);

    const fillCap = (el, color) => {
      if (!el) return;
      el.innerHTML = '';
      const list = (state.captured[color] || []).slice().sort((a, b) => (PIECE_ORDER[a[1]] ?? 9) - (PIECE_ORDER[b[1]] ?? 9));
      for (const code of list) {
        const disc = document.createElement('span');
        disc.className = `xq-cap-disc ${code[0] === 'r' ? 'is-red' : 'is-black'}`;
        disc.textContent = HANZI[code] || code;
        el.appendChild(disc);
      }
    };
    fillCap($('#xq-top-captured'), topColor);
    fillCap($('#xq-bottom-captured'), botColor);

    const statusEl = $('#xq-turn-status');
    if (statusEl) {
      statusEl.classList.toggle('is-check-alert', Boolean(state.inCheck && !state.ended));
      if (state.ended) {
        statusEl.textContent = 'Ván cờ kết thúc';
      } else if (state.yourTurn) {
        statusEl.textContent = state.inCheck ? '⚠️ ĐANG BỊ CHIẾU TƯỚNG!' : 'Lượt của bạn';
      } else {
        statusEl.textContent = state.isBot ? 'Máy AI đang tính nước...' : 'Lượt đối thủ';
      }
    }

    const timePill = $('#xq-match-time-pill');
    if (timePill) {
      timePill.textContent = state.isBot ? '🤖 Đấu AI' : `⏱️ ${state.matchMinutes} phút`;
    }
    $('#xq-series-pill').textContent = `${state.series.self} — ${state.series.opponent}`;

    const undoBtn = $('#xq-btn-undo');
    if (undoBtn) {
      undoBtn.hidden = !state.isBot || state.ended;
      undoBtn.disabled = !state.canUndo;
    }
    $('#xq-btn-offer-draw').hidden = state.isBot || state.ended;
    $('#xq-btn-resign').hidden = state.ended;
    $('#xq-chat-card').hidden = state.isBot;
    syncSoundButton();
  }

  function renderMoveHistory() {
    const host = $('#xq-moves-list');
    const countEl = $('#xq-move-count');
    if (!host) return;
    const hist = state.history || [];
    if (countEl) countEl.textContent = `${hist.length} nước`;

    if (!hist.length) {
      host.innerHTML = '<p class="xq-empty-note">Chưa có nước đi nào.</p>';
      return;
    }

    host.innerHTML = '';
    for (let i = 0; i < hist.length; i += 2) {
      const row = document.createElement('div');
      row.className = 'xq-move-row';
      const num = document.createElement('span');
      num.className = 'xq-move-num';
      num.textContent = `${Math.floor(i / 2) + 1}.`;
      const rMove = document.createElement('span');
      rMove.className = 'xq-move-r';
      rMove.textContent = hist[i] ? hist[i].notation : '';
      const bMove = document.createElement('span');
      bMove.className = 'xq-move-b';
      bMove.textContent = hist[i + 1] ? hist[i + 1].notation : '';
      row.append(num, rMove, bMove);
      host.appendChild(row);
    }
    host.scrollTop = host.scrollHeight;
  }

  function appendChat({ from, username, text }) {
    const box = $('#xq-chat-messages');
    if (!box) return;
    const empty = box.querySelector('.xq-empty-note');
    if (empty) empty.remove();

    const row = document.createElement('div');
    row.className = `chat-msg-row${from === 'you' ? ' is-you' : ''}`;
    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';
    const author = document.createElement('span');
    author.className = 'chat-msg-author';
    author.textContent = from === 'you' ? 'Bạn' : username;
    meta.appendChild(author);
    const bubble = document.createElement('div');
    bubble.className = 'chat-msg-bubble';
    bubble.textContent = text;
    row.append(meta, bubble);
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  // ---------------- Room Rendering ----------------
  function renderRoomCodeTiles(code) {
    const host = $('#xq-room-code');
    const chars = String(code || '-----').padEnd(5, '-').slice(0, 5).split('');
    if (host) host.innerHTML = chars.map((ch) => `<span class="code-tile">${ch}</span>`).join('');
    const inline = $('#xq-room-code-inline');
    if (inline) inline.textContent = code || '-----';
  }

  function renderRoom() {
    const r = state.room;
    if (!r) return;

    renderRoomCodeTiles(r.code);
    $('#xq-room-self-name').textContent = r.self.username;
    $('#xq-room-self-role').textContent = r.isHost ? 'CHỦ PHÒNG · BẠN' : 'BẠN';
    $('#xq-room-self-stats').textContent = r.self.isGuest
      ? 'Tài khoản khách'
      : `${r.self.xiangqiWins || 0}T · ${r.self.xiangqiDraws || 0}H · ${r.self.xiangqiLosses || 0}B`;
    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#xq-room-self-avatar'), r.self.avatar, r.self.username);
    }

    $$('#xq-room-time-switch .xq-chip').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.roomMins) === Number(r.minutes));
      btn.disabled = !r.isHost;
    });

    const waitSlot = $('#xq-room-wait-slot');
    const oppCard = $('#xq-room-opp-card');
    const kickBtn = $('#xq-room-kick');
    const startBtn = $('#xq-btn-start-room');
    const leaveBtn = $('#xq-btn-leave-room');
    const statusText = $('#xq-room-status-text');

    if (r.opponent) {
      waitSlot.hidden = true;
      oppCard.hidden = false;
      $('#xq-room-opp-name').textContent = r.opponent.username;
      $('#xq-room-opp-role').textContent = r.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG';
      $('#xq-room-opp-stats').textContent = r.opponent.isGuest
        ? 'Tài khoản khách'
        : `${r.opponent.xiangqiWins || 0}T · ${r.opponent.xiangqiDraws || 0}H · ${r.opponent.xiangqiLosses || 0}B`;
      if (cfg.renderAvatarElement) {
        cfg.renderAvatarElement($('#xq-room-opp-avatar'), r.opponent.avatar, r.opponent.username);
      }
      kickBtn.hidden = !r.isHost;
      $('#xq-room-heading').textContent = 'Sẵn Sàng Đấu Cờ Tướng';
      $('#xq-room-sub').textContent = r.isHost
        ? `Đối thủ đã vào phòng (${r.minutes} phút/bên). Bấm "Bắt đầu ván cờ"!`
        : `Thời gian mỗi bên: ${r.minutes} phút. Đang chờ chủ phòng bắt đầu...`;
      statusText.textContent = r.isHost
        ? 'Đã đủ 2 kỳ thủ — sẵn sàng bắt đầu (2/2)'
        : 'Đang chờ chủ phòng bắt đầu ván cờ (2/2)';
    } else {
      waitSlot.hidden = false;
      oppCard.hidden = true;
      kickBtn.hidden = true;
      $('#xq-room-heading').textContent = 'Chờ Đối Thủ Vào Phòng';
      $('#xq-room-sub').textContent = 'Gửi mã phòng bên phải cho bạn bè để cùng đấu Cờ Tướng 1v1.';
      statusText.textContent = 'Cần đủ 2 kỳ thủ để bắt đầu (1/2)';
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

  // ---------------- Match State Sync ----------------
  function applyMatchState(payload, { isFreshStart = false } = {}) {
    stopQueueTimer();
    state.view = 'match';
    state.room = null;
    state.matchId = payload.matchId;
    state.lastMatchId = payload.matchId;
    if (payload.reconnectToken) state.reconnectToken = payload.reconnectToken;
    state.isBot = Boolean(payload.isBot);
    state.matchMinutes = payload.minutes || 10;
    state.yourColor = payload.yourColor;
    state.oppColor = payload.oppColor;
    if (isFreshStart) state.flipped = false;
    state.turn = payload.turn;
    state.yourTurn = Boolean(payload.yourTurn);
    state.board = payload.board;
    state.legalMoves = payload.legalMoves || {};
    state.inCheck = Boolean(payload.inCheck);
    state.checkGeneral = payload.checkGeneral || null;
    state.lastMove = payload.lastMove || null;
    state.history = payload.history || [];
    state.captured = payload.captured || { r: [], b: [] };
    state.clocks = payload.clocks || { r: 600000, b: 600000 };
    state.clockAnchorAt = Date.now();
    state.canUndo = Boolean(payload.canUndo);
    state.opponentOnline = payload.opponentOnline !== false;
    state.series = payload.series || { self: 0, opponent: 0 };
    state.selfInfo = payload.self || state.selfInfo;
    state.oppInfo = payload.opponent || state.oppInfo;
    state.selectedSq = null;
    state.ended = false;
    state.canRematch = false;
    state.rematchPending = false;
    state.incomingRematch = false;

    if (state.matchId && state.reconnectToken) {
      saveReconnectInfo(state.matchId, state.reconnectToken);
    }

    if (isFreshStart) {
      $('#xq-result-banner').hidden = true;
      $('#xq-draw-offer-bar').hidden = true;
      $('#xq-rematch-notice').hidden = true;
      $('#xq-chat-messages').innerHTML = '<p class="xq-empty-note">Gửi lời chào tới đối thủ của bạn!</p>';
    }

    syncView();
    renderBoard();
    renderCapturedAndPlayers();
    renderMoveHistory();
    startClockLoop();
  }

  function reasonText(reason, outcome) {
    switch (reason) {
      case 'checkmate':
        return outcome === 'win' ? 'Chiếu bí tuyệt đẹp! Đối thủ hết đường cứu Tướng.' : 'Bạn đã bị chiếu bí.';
      case 'stalemate':
        return outcome === 'win' ? 'Đối thủ hết nước đi hợp lệ (bị xử thua theo luật Cờ Tướng).' : 'Bạn hết nước đi hợp lệ (bị xử thua theo luật Cờ Tướng).';
      case 'timeout':
        return outcome === 'win' ? 'Đối thủ đã hết thời gian suy nghĩ.' : 'Bạn đã hết thời gian suy nghĩ.';
      case 'resign':
        return outcome === 'win' ? 'Đối thủ đã đầu hàng.' : 'Bạn đã xin đầu hàng.';
      case 'opponent_left':
        return 'Đối thủ đã rời khỏi ván đấu quá thời gian kết nối lại.';
      case 'draw_agreed':
        return 'Hai bên đã đồng ý hòa cờ.';
      case 'insufficient':
        return 'Hòa cờ do hai bên không còn đủ quân tấn công để chiếu bí.';
      case 'threefold':
        return 'Hòa cờ do lặp lại trạng thái bàn cờ 3 lần.';
      case 'sixty_move':
        return 'Hòa cờ theo luật 60 nước không ăn quân.';
      default:
        return 'Ván cờ đã kết thúc.';
    }
  }

  // ---------------- Socket Binding ----------------
  function bindSocket(socket) {
    if (!socket || boundSocket === socket) return;
    boundSocket = socket;

    socket.on('xiangqi_error', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('xiangqi_notice', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('xiangqi_queue_joined', ({ minutes } = {}) => {
      state.view = 'searching';
      state.queueMins = minutes || state.selectedMins;
      $('#xq-queue-label').textContent = `ĐANG TÌM ĐỐI THỦ CỜ TƯỚNG · ${state.queueMins} PHÚT`;
      syncView();
      startQueueTimer();
    });

    socket.on('xiangqi_queue_left', () => {
      stopQueueTimer();
      if (state.view === 'searching') returnToLobby();
    });

    socket.on('xiangqi_room_state', (room) => {
      stopQueueTimer();
      state.view = 'room';
      state.room = room;
      syncView();
      renderRoom();
    });

    socket.on('xiangqi_room_closed', ({ message } = {}) => {
      returnToLobby();
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('xiangqi_match_start', (payload) => {
      state.animateMove = null;
      applyMatchState(payload, { isFreshStart: true });
      playWoodClack(false);
    });

    socket.on('xiangqi_state_sync', (payload) => {
      state.animateMove = null;
      applyMatchState(payload, { isFreshStart: true });
      if (cfg.toast) cfg.toast('Đã khôi phục ván Cờ Tướng đang dở!');
    });

    socket.on('xiangqi_reconnect_failed', () => {
      clearReconnectInfo();
    });

    socket.on('xiangqi_state_update', (payload) => {
      if (!state.matchId || payload.matchId !== state.matchId) return;
      state.turn = payload.turn;
      state.yourTurn = Boolean(payload.yourTurn);
      state.board = payload.board;
      state.legalMoves = payload.legalMoves || {};
      state.inCheck = Boolean(payload.inCheck);
      state.checkGeneral = payload.checkGeneral || null;
      state.lastMove = payload.lastMove || null;
      state.animateMove = payload.undone ? null : payload.lastMove;
      state.history = payload.history || [];
      state.captured = payload.captured || { r: [], b: [] };
      state.clocks = payload.clocks || state.clocks;
      state.clockAnchorAt = Date.now();
      state.canUndo = Boolean(payload.canUndo);
      state.selectedSq = null;
      $('#xq-draw-offer-bar').hidden = true;

      renderBoard();
      renderCapturedAndPlayers();
      renderMoveHistory();
      renderClockDisplays();

      if (payload.undone) {
        if (cfg.toast) cfg.toast('Đã đi lại nước trước.');
        playWoodClack(false);
      } else {
        playWoodClack(Boolean(payload.lastMove && payload.lastMove.captured));
        if (state.inCheck) triggerCheckAlert();
      }
    });

    socket.on('xiangqi_player_status', ({ matchId, online } = {}) => {
      if (!state.matchId || matchId !== state.matchId) return;
      state.opponentOnline = Boolean(online);
      renderCapturedAndPlayers();
      if (cfg.toast) {
        cfg.toast(online ? 'Đối thủ đã kết nối lại ván đấu.' : 'Đối thủ tạm mất kết nối — đang chờ kết nối lại...');
      }
    });

    socket.on('xiangqi_draw_offered', ({ matchId, fromUsername } = {}) => {
      if (!state.matchId || matchId !== state.matchId || state.ended) return;
      $('#xq-draw-offer-text').textContent = `${fromUsername || 'Đối thủ'} xin hòa ván Cờ Tướng này.`;
      $('#xq-draw-offer-bar').hidden = false;
    });

    socket.on('xiangqi_match_over', (payload) => {
      if (state.matchId && payload.matchId !== state.matchId) return;
      stopClocks();
      clearReconnectInfo();
      state.ended = true;
      state.yourTurn = false;
      state.legalMoves = {};
      state.selectedSq = null;
      state.canUndo = false;
      state.clocks = payload.clocks || state.clocks;
      state.series = payload.series || state.series;
      state.canRematch = Boolean(payload.canRematch);
      $('#xq-draw-offer-bar').hidden = true;

      const banner = $('#xq-result-banner');
      banner.hidden = false;
      banner.classList.remove('is-lose');
      if (payload.outcome === 'win') {
        $('#xq-result-title').textContent = 'CHIẾN THẮNG!';
      } else if (payload.outcome === 'lose') {
        banner.classList.add('is-lose');
        $('#xq-result-title').textContent = 'THẤT BẠI';
      } else {
        $('#xq-result-title').textContent = 'HÒA CỜ!';
      }
      $('#xq-result-desc').textContent = reasonText(payload.reason, payload.outcome);

      const rematchBtn = $('#xq-btn-rematch');
      rematchBtn.hidden = !state.canRematch;
      rematchBtn.disabled = false;
      rematchBtn.textContent = state.isBot ? 'Chơi ván mới' : 'Tái đấu';
      $('#xq-rematch-notice').hidden = true;

      renderBoard();
      renderCapturedAndPlayers();
      renderClockDisplays();
      playEndSfx(payload.outcome);

      if (!payload.isBot && payload.self && cfg.onStatsUpdated) {
        cfg.onStatsUpdated({
          xiangqiWins: payload.self.xiangqiWins,
          xiangqiLosses: payload.self.xiangqiLosses,
          xiangqiDraws: payload.self.xiangqiDraws,
        });
        updateMyRecordHeader();
      }
    });

    socket.on('xiangqi_chat', (msg) => {
      if (!state.matchId || msg.matchId !== state.matchId) return;
      appendChat(msg);
    });

    socket.on('xiangqi_rematch_waiting', ({ matchId, opponent } = {}) => {
      if (matchId !== state.lastMatchId) return;
      state.rematchPending = true;
      $('#xq-btn-rematch').disabled = true;
      $('#xq-btn-rematch').textContent = 'Đang chờ...';
      const notice = $('#xq-rematch-notice');
      notice.textContent = `Đã gửi lời mời tái đấu tới ${opponent || 'đối thủ'}...`;
      notice.hidden = false;
    });

    socket.on('xiangqi_rematch_invite', ({ matchId, fromUsername } = {}) => {
      if (matchId !== state.lastMatchId) return;
      state.incomingRematch = true;
      const notice = $('#xq-rematch-notice');
      notice.textContent = `${fromUsername || 'Đối thủ'} muốn tái đấu (đổi bên Đỏ/Đen)!`;
      notice.hidden = false;
      const btn = $('#xq-btn-rematch');
      btn.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Chấp nhận tái đấu';
    });

    socket.on('xiangqi_rematch_declined', ({ matchId, byUsername } = {}) => {
      if (matchId !== state.lastMatchId) return;
      state.rematchPending = false;
      $('#xq-btn-rematch').disabled = false;
      $('#xq-btn-rematch').textContent = 'Tái đấu';
      $('#xq-rematch-notice').hidden = true;
      if (cfg.toast) cfg.toast(`${byUsername || 'Đối thủ'} đã từ chối tái đấu.`);
    });

    socket.on('xiangqi_rematch_unavailable', ({ matchId, message } = {}) => {
      if (matchId !== state.lastMatchId) return;
      state.canRematch = false;
      state.rematchPending = false;
      $('#xq-btn-rematch').hidden = true;
      $('#xq-rematch-notice').hidden = true;
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('connect', () => {
      const saved = loadReconnectInfo();
      if (saved && saved.matchId && saved.token && state.view === 'match' && !state.ended) {
        socket.emit('xiangqi_reconnect', { matchId: saved.matchId, reconnectToken: saved.token });
      }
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
        () => cfg.toast && cfg.toast(`Đã sao chép mã phòng Cờ Tướng: ${code}`),
        () => cfg.toast && cfg.toast(`Mã phòng Cờ Tướng: ${code}`)
      );
    } else if (cfg.toast) {
      cfg.toast(`Mã phòng Cờ Tướng: ${code}`);
    }
  }

  function bindControls() {
    $$('#xq-time-picker .xq-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedMins = Number(btn.dataset.xqMins) || 10;
        $$('#xq-time-picker .xq-chip').forEach((b) => {
          b.classList.toggle('active', Number(b.dataset.xqMins) === state.selectedMins);
        });
      });
    });

    $$('#xq-ai-diff-picker .xq-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.aiDifficulty = btn.dataset.aiDiff || 'medium';
        $$('#xq-ai-diff-picker .xq-chip').forEach((b) => {
          b.classList.toggle('active', b.dataset.aiDiff === state.aiDifficulty);
        });
      });
    });

    $$('#xq-ai-color-picker .xq-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.aiColor = btn.dataset.aiColor === 'b' ? 'b' : 'r';
        $$('#xq-ai-color-picker .xq-chip').forEach((b) => {
          b.classList.toggle('active', b.dataset.aiColor === state.aiColor);
        });
      });
    });

    $('#xq-btn-queue').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('xiangqi_join_queue', { minutes: state.selectedMins });
    });

    $('#xq-btn-cancel-queue').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('xiangqi_leave_queue');
      returnToLobby();
    });

    $('#xq-btn-create').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('xiangqi_create_room', { minutes: state.selectedMins });
    });

    $('#xq-join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = ($('#xq-code-input').value || '').trim().toUpperCase();
      if (!code) {
        if (cfg.toast) cfg.toast('Vui lòng nhập mã phòng gồm 5 ký tự.');
        return;
      }
      const s = requireSocket();
      if (!s) return;
      s.emit('xiangqi_join_room', { code });
    });

    $('#xq-btn-play-ai').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('xiangqi_play_ai', { difficulty: state.aiDifficulty, playerColor: state.aiColor });
    });

    $('#xq-room-code').addEventListener('click', copyRoomCode);
    $('#xq-btn-copy-code').addEventListener('click', copyRoomCode);

    $$('#xq-room-time-switch .xq-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!state.room || !state.room.isHost) return;
        const s = requireSocket();
        if (!s) return;
        s.emit('xiangqi_set_time', { minutes: Number(btn.dataset.roomMins) });
      });
    });

    $('#xq-room-kick').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('xiangqi_kick_guest');
    });

    $('#xq-btn-leave-room').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('xiangqi_leave_room');
      returnToLobby();
    });

    $('#xq-btn-start-room').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('xiangqi_start_room');
    });

    // Match actions
    $('#xq-btn-flip').addEventListener('click', () => {
      state.flipped = !state.flipped;
      renderBoard();
      renderCapturedAndPlayers();
      renderClockDisplays();
    });

    $('#xq-btn-sound').addEventListener('click', () => {
      soundEnabled = !soundEnabled;
      try { localStorage.setItem(STORAGE_SOUND, soundEnabled ? 'on' : 'off'); } catch {}
      syncSoundButton();
      if (soundEnabled) playWoodClack(false);
    });

    $('#xq-btn-undo').addEventListener('click', () => {
      if (!state.matchId || state.ended || !state.isBot || !state.canUndo) return;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('xiangqi_undo', { matchId: state.matchId });
    });

    $('#xq-btn-offer-draw').addEventListener('click', () => {
      if (!state.matchId || state.ended || state.isBot) return;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('xiangqi_offer_draw', { matchId: state.matchId });
    });

    $('#xq-btn-accept-draw').addEventListener('click', () => {
      $('#xq-draw-offer-bar').hidden = true;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s && state.matchId) s.emit('xiangqi_respond_draw', { matchId: state.matchId, accept: true });
    });

    $('#xq-btn-decline-draw').addEventListener('click', () => {
      $('#xq-draw-offer-bar').hidden = true;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s && state.matchId) s.emit('xiangqi_respond_draw', { matchId: state.matchId, accept: false });
    });

    $('#xq-btn-resign').addEventListener('click', () => {
      if (!state.matchId || state.ended) return;
      const doResign = () => {
        if (!state.matchId || state.ended) return;
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('xiangqi_resign', { matchId: state.matchId });
      };
      if (cfg.confirmSurrender) {
        cfg.confirmSurrender({
          title: 'Xác nhận đầu hàng Cờ Tướng',
          desc: 'Bạn sẽ nhận kết quả thua và ván Cờ Tướng kết thúc ngay lập tức.',
          confirmLabel: 'Đầu hàng',
          onConfirm: doResign,
        });
      } else {
        doResign();
      }
    });

    $('#xq-btn-rematch').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      if (state.isBot) {
        s.emit('xiangqi_play_ai', { difficulty: state.aiDifficulty, playerColor: state.aiColor });
        return;
      }
      if (!state.lastMatchId || state.rematchPending) return;
      if (state.incomingRematch) {
        s.emit('xiangqi_respond_rematch', { matchId: state.lastMatchId, accept: true });
      } else {
        s.emit('xiangqi_request_rematch', { matchId: state.lastMatchId });
      }
    });

    $('#xq-btn-back-lobby').addEventListener('click', returnToLobby);

    // Chat with Vietnamese IME safety
    let composing = false;
    const chatInput = $('#xq-chat-input');
    chatInput.addEventListener('compositionstart', () => { composing = true; });
    chatInput.addEventListener('compositionend', () => { composing = false; });

    $('#xq-chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (composing || !state.matchId || state.ended || state.isBot) return;
      const text = chatInput.value.normalize('NFC').trim();
      if (!text) return;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('xiangqi_chat', { matchId: state.matchId, text });
      chatInput.value = '';
      chatInput.focus();
    });
  }

  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;
    bindCanvasEvents();
    bindControls();
    syncSoundButton();
    syncView();
    updateMyRecordHeader();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (state.view === 'match' && state.board) renderBoard();
      }).catch(() => {});
    }
    window.addEventListener('resize', () => {
      if (state.view === 'match' && state.board) renderBoard();
    });
  }

  function onEnter() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (s) {
      bindSocket(s);
      const saved = loadReconnectInfo();
      if (saved && saved.matchId && saved.token && state.view !== 'match') {
        if (s.connected) {
          s.emit('xiangqi_reconnect', { matchId: saved.matchId, reconnectToken: saved.token });
        } else {
          s.once('connect', () => {
            const latest = loadReconnectInfo();
            if (latest && latest.matchId && latest.token && state.view !== 'match') {
              s.emit('xiangqi_reconnect', { matchId: latest.matchId, reconnectToken: latest.token });
            }
          });
        }
      }
    }
    syncSoundButton();
    syncView();
    updateMyRecordHeader();
  }

  function onLeave() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (state.view === 'room' && s) {
      s.emit('xiangqi_leave_room');
      returnToLobby();
    } else if (state.view === 'searching' && s) {
      s.emit('xiangqi_leave_queue');
      returnToLobby();
    } else if (state.view === 'match' && state.isBot) {
      if (s && state.matchId && !state.ended) s.emit('xiangqi_leave_match', { matchId: state.matchId });
      returnToLobby();
    }
  }

  function isInActiveMatch() {
    return state.view === 'match' && !state.ended && !state.isBot;
  }

  function hasPendingReconnect() {
    const saved = loadReconnectInfo();
    return Boolean(saved && saved.matchId && saved.token);
  }

  window.DrakenXiangqi = {
    init,
    onEnter,
    onLeave,
    bindSocket,
    isInActiveMatch,
    updateMyRecordHeader,
    hasPendingReconnect,
    clearReconnect: clearReconnectInfo,
  };
})();
