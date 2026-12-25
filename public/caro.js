(() => {
  const BOARD_SIZE = 15;
  const HOSHI_POINTS = new Set(['3,3', '3,11', '7,7', '11,3', '11,11']);
  const COL_LETTERS = Array.from({ length: BOARD_SIZE }, (_, i) => String.fromCharCode(65 + i));

  let cfg = {
    toast: () => {},
    renderAvatarElement: null,
    confirmSurrender: null,
    getSocket: () => null,
    getAccount: () => ({ username: null, isGuest: true, caroWins: 0, caroLosses: 0 }),
    onStatsUpdated: () => {},
  };

  let initialized = false;
  let boundSocket = null;
  let audioCtx = null;

  const state = {
    view: 'lobby', // 'lobby' | 'searching' | 'room' | 'match'
    room: null,
    queueStartedAt: 0,
    queueTimerId: null,
    matchId: null,
    lastMatchId: null,
    board: createBoard(),
    yourSymbol: 'X',
    oppSymbol: 'O',
    yourTurn: false,
    ended: false,
    pendingMove: false,
    previewMove: null, // [r, c] client-only touch preview before confirm
    lastMove: null, // [r, c]
    movesCount: 0,
    turnTimerId: null,
    canRematch: false,
    rematchPending: false,
    incomingRematch: false,
    series: { self: 0, opponent: 0 },
    selfInfo: null,
    oppInfo: null,
  };

  const $ = (sel) => document.querySelector(sel);

  function createBoard() {
    return Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(''));
  }

  function formatMMSS(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }

  function coordText(r, c) {
    return `${COL_LETTERS[c] || '?'}${r + 1}`;
  }

  // ---------------- Audio SFX ----------------
  function playTone(freq, dur, type = 'triangle', gainVal = 0.04, delay = 0) {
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
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch {}
  }

  function playPlaceSfx(isYou) {
    playTone(isYou ? 520 : 390, 0.07, 'triangle', 0.045);
  }

  function playWinSfx() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => playTone(f, 0.2, 'triangle', 0.055, idx * 0.08));
  }

  function playLoseSfx() {
    playTone(230, 0.16, 'sawtooth', 0.03, 0);
    playTone(170, 0.22, 'sawtooth', 0.03, 0.12);
  }

  // ---------------- View Switching ----------------
  function syncView() {
    $('#caro-view-lobby').hidden = state.view !== 'lobby';
    $('#caro-view-searching').hidden = state.view !== 'searching';
    $('#caro-view-room').hidden = state.view !== 'room';
    $('#caro-view-match').hidden = state.view !== 'match';
    const screen = $('#screen-caro');
    if (screen) screen.classList.toggle('caro-in-match', state.view === 'match');
  }

  function updateMyRecordHeader() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    const w = Number(acc.caroWins) || 0;
    const l = Number(acc.caroLosses) || 0;
    const el = $('#caro-my-record');
    if (el) el.textContent = `${w}T · ${l}B`;
  }

  function stopQueueTimer() {
    clearInterval(state.queueTimerId);
    state.queueTimerId = null;
  }

  function startQueueTimer() {
    stopQueueTimer();
    state.queueStartedAt = Date.now();
    $('#caro-queue-timer').textContent = '00:00';
    state.queueTimerId = setInterval(() => {
      $('#caro-queue-timer').textContent = formatMMSS(Date.now() - state.queueStartedAt);
    }, 500);
  }

  function stopTurnTimer() {
    clearInterval(state.turnTimerId);
    state.turnTimerId = null;
    const row = $('#caro-timer-row');
    const val = $('#caro-timer-val');
    const bar = $('#caro-timer-bar');
    if (row) row.classList.remove('is-warning', 'is-danger');
    if (val) val.textContent = '—';
    if (bar) bar.style.width = '0%';
  }

  function startTurnTimer(deadline, durationMs = 30000) {
    stopTurnTimer();
    const row = $('#caro-timer-row');
    const val = $('#caro-timer-val');
    const bar = $('#caro-timer-bar');
    if (!deadline || !row || !val || !bar) return;

    const total = Math.max(1000, Number(durationMs) || 30000);
    const tick = () => {
      const rem = Math.max(0, deadline - Date.now());
      const secs = Math.ceil(rem / 1000);
      const pct = Math.max(0, Math.min(100, (rem / total) * 100));
      val.textContent = `${secs}s`;
      bar.style.width = `${pct}%`;
      row.classList.toggle('is-danger', secs <= 6);
      row.classList.toggle('is-warning', secs > 6 && secs <= 12);
      if (rem <= 0) {
        clearPreview();
        clearInterval(state.turnTimerId);
        state.turnTimerId = null;
      }
    };
    tick();
    state.turnTimerId = setInterval(tick, 150);
  }

  function returnToLobby() {
    stopQueueTimer();
    stopTurnTimer();
    clearPreview();
    state.view = 'lobby';
    state.room = null;
    state.matchId = null;
    state.ended = false;
    state.pendingMove = false;
    $('#caro-result-banner').hidden = true;
    syncView();
    updateMyRecordHeader();
    try { window.scrollTo(0, 0); } catch {}
  }

  // ---------------- Room Rendering ----------------
  function renderRoomCodeTiles(code) {
    const host = $('#caro-room-code');
    const chars = String(code || '-----').padEnd(5, '-').slice(0, 5).split('');
    if (host) host.innerHTML = chars.map((ch) => `<span class="code-tile">${ch}</span>`).join('');
    const inline = $('#caro-room-code-inline');
    if (inline) inline.textContent = code || '-----';
  }

  function renderRoom() {
    const r = state.room;
    if (!r) return;

    renderRoomCodeTiles(r.code);
    $('#caro-room-self-name').textContent = r.self.username;
    $('#caro-room-self-role').textContent = r.isHost ? 'CHỦ PHÒNG · BẠN' : 'BẠN';
    $('#caro-room-self-stats').textContent = r.self.isGuest
      ? 'Tài khoản khách'
      : `${r.self.caroWins || 0} thắng · ${r.self.caroLosses || 0} thua`;
    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#caro-room-self-avatar'), r.self.avatar, r.self.username);
    }

    const waitSlot = $('#caro-room-wait-slot');
    const oppCard = $('#caro-room-opp-card');
    const kickBtn = $('#caro-room-kick');
    const startBtn = $('#caro-btn-start-room');
    const leaveBtn = $('#caro-btn-leave-room');
    const statusText = $('#caro-room-status-text');

    if (r.opponent) {
      waitSlot.hidden = true;
      oppCard.hidden = false;
      $('#caro-room-opp-name').textContent = r.opponent.username;
      $('#caro-room-opp-role').textContent = r.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG';
      $('#caro-room-opp-stats').textContent = r.opponent.isGuest
        ? 'Tài khoản khách'
        : `${r.opponent.caroWins || 0} thắng · ${r.opponent.caroLosses || 0} thua`;
      if (cfg.renderAvatarElement) {
        cfg.renderAvatarElement($('#caro-room-opp-avatar'), r.opponent.avatar, r.opponent.username);
      }
      kickBtn.hidden = !r.isHost;
      $('#caro-room-heading').textContent = 'SẴN SÀNG ĐẤU CỜ CARO';
      $('#caro-room-sub').textContent = r.isHost
        ? 'Đối thủ đã vào phòng. Bấm "Bắt đầu ván đấu" để vào bàn cờ!'
        : 'Bạn đã vào phòng. Đang chờ chủ phòng bắt đầu...';
      statusText.textContent = r.isHost
        ? 'Đã đủ 2 người chơi — sẵn sàng bắt đầu (2/2)'
        : 'Đang chờ chủ phòng bắt đầu ván đấu (2/2)';
    } else {
      waitSlot.hidden = false;
      oppCard.hidden = true;
      kickBtn.hidden = true;
      $('#caro-room-heading').textContent = 'CHỜ ĐỐI THỦ VÀO PHÒNG';
      $('#caro-room-sub').textContent = 'Gửi mã phòng cho bạn bè để vào bàn đấu Cờ Caro 1v1.';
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

  // ---------------- Board Rendering ----------------
  function buildBoardDom() {
    const boardEl = $('#caro-board');
    if (!boardEl) return;
    boardEl.innerHTML = '';

    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'caro-cell';
        if (HOSHI_POINTS.has(`${r},${c}`)) cell.classList.add('is-hoshi');
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);
        cell.dataset.hoverSym = state.yourSymbol;
        cell.setAttribute('aria-label', `Ô ${coordText(r, c)}`);
        // Keyboard accessibility only; pointer/touch handled on board to avoid double-triggering
        cell.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            submitMove(r, c);
          }
        });
        boardEl.appendChild(cell);
      }
    }
    clearPreview();
    syncBoardTurnClasses();
  }

  function clearPreview() {
    state.previewMove = null;
    const boardEl = $('#caro-board');
    if (boardEl) {
      boardEl.querySelectorAll('.is-preview, .is-guide-row, .is-guide-col').forEach((el) => {
        el.classList.remove('is-preview', 'is-guide-row', 'is-guide-col');
        const ghost = el.querySelector('.caro-preview-mark');
        if (ghost) ghost.remove();
      });
    }
    const bar = $('#caro-confirm-bar');
    if (bar) bar.hidden = true;
  }

  function setPreview(r, c) {
    if (state.view !== 'match' || state.ended || !state.yourTurn || state.pendingMove) return;
    if (state.board[r][c]) return;

    clearPreview();
    state.previewMove = [r, c];

    const boardEl = $('#caro-board');
    if (boardEl) {
      for (let i = 0; i < BOARD_SIZE; i++) {
        const rowCell = getCellEl(r, i);
        if (rowCell) rowCell.classList.add('is-guide-row');
        const colCell = getCellEl(i, c);
        if (colCell) colCell.classList.add('is-guide-col');
      }
      const target = getCellEl(r, c);
      if (target) {
        target.classList.add('is-preview');
        const ghost = document.createElement('span');
        ghost.className = `caro-mark caro-preview-mark ${state.yourSymbol === 'X' ? 'mark-x' : 'mark-o'}`;
        ghost.textContent = state.yourSymbol;
        target.appendChild(ghost);
      }
    }

    const bar = $('#caro-confirm-bar');
    const coordEl = $('#caro-confirm-coord');
    if (coordEl) coordEl.textContent = `Ô ${coordText(r, c)}`;
    if (bar) bar.hidden = false;
  }

  function submitMove(r, c) {
    if (state.view !== 'match' || state.ended || !state.yourTurn || state.pendingMove) return;
    if (state.board[r][c]) return;
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (!s || !state.matchId) return;
    clearPreview();
    state.pendingMove = true;
    s.emit('caro_move', { matchId: state.matchId, r, c });
  }

  function isTouchInteraction(pointerEvent) {
    if (pointerEvent && (pointerEvent.pointerType === 'touch' || pointerEvent.pointerType === 'pen')) {
      return true;
    }
    return Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }

  function bindBoardPointerEvents() {
    const boardEl = $('#caro-board');
    if (!boardEl || boardEl.dataset.pointerBound) return;
    boardEl.dataset.pointerBound = 'true';

    let downPointerId = null;
    let downX = 0;
    let downY = 0;

    boardEl.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1) e.preventDefault();
    }, { passive: false });

    boardEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (state.view !== 'match' || state.ended || !state.yourTurn || state.pendingMove) return;
      downPointerId = e.pointerId;
      downX = e.clientX;
      downY = e.clientY;
    });

    boardEl.addEventListener('pointerup', (e) => {
      if (downPointerId !== e.pointerId) return;
      downPointerId = null;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 18) return;

      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const cell = hit && hit.closest ? hit.closest('#caro-board .caro-cell') : null;
      if (!cell || !boardEl.contains(cell)) return;

      const r = Number(cell.dataset.r);
      const c = Number(cell.dataset.c);
      if (state.board[r][c]) return;

      if (isTouchInteraction(e)) {
        if (state.previewMove && state.previewMove[0] === r && state.previewMove[1] === c) {
          submitMove(r, c);
        } else {
          setPreview(r, c);
        }
      } else {
        submitMove(r, c);
      }
    });

    boardEl.addEventListener('pointercancel', () => {
      downPointerId = null;
    });
  }

  function getCellEl(r, c) {
    return document.querySelector(`#caro-board .caro-cell[data-r="${r}"][data-c="${c}"]`);
  }

  function syncBoardTurnClasses() {
    const boardEl = $('#caro-board');
    if (!boardEl) return;
    const canPlay = state.view === 'match' && !state.ended && state.yourTurn;
    boardEl.classList.toggle('is-my-turn', canPlay);
    boardEl.classList.toggle('my-sym-o', state.yourSymbol === 'O');

    const selfHud = $('#caro-hud-self');
    const oppHud = $('#caro-hud-opp');
    if (selfHud) selfHud.classList.toggle('is-active-turn', !state.ended && state.yourTurn);
    if (oppHud) oppHud.classList.toggle('is-active-turn', !state.ended && !state.yourTurn);

    const pill = $('#caro-turn-pill');
    if (pill) {
      pill.classList.remove('is-opp', 'is-ended');
      if (state.ended) {
        pill.textContent = 'VÁN ĐẤU KẾT THÚC';
        pill.classList.add('is-ended');
      } else if (state.yourTurn) {
        pill.textContent = `LƯỢT CỦA BẠN (${state.yourSymbol})`;
      } else {
        pill.textContent = `LƯỢT ĐỐI THỦ (${state.oppSymbol})`;
        pill.classList.add('is-opp');
      }
    }

    const surrenderBtn = $('#caro-btn-surrender');
    if (surrenderBtn) surrenderBtn.hidden = state.ended;
  }

  function applyMove({ r, c, symbol, by, movesCount, yourTurn, turnDeadline, turnDurationMs }) {
    clearPreview();
    state.pendingMove = false;
    state.board[r][c] = symbol;
    state.movesCount = movesCount;
    state.yourTurn = Boolean(yourTurn);

    if (state.lastMove) {
      const prev = getCellEl(state.lastMove[0], state.lastMove[1]);
      if (prev) prev.classList.remove('is-last');
    }
    state.lastMove = [r, c];

    const cell = getCellEl(r, c);
    if (cell) {
      cell.classList.add('has-mark', 'is-last');
      cell.innerHTML = `<span class="caro-mark ${symbol === 'X' ? 'mark-x' : 'mark-o'}">${symbol}</span>`;
    }

    $('#caro-info-moves').textContent = String(movesCount);
    $('#caro-info-last').textContent = coordText(r, c);

    playPlaceSfx(by === 'you');
    syncBoardTurnClasses();
    if (turnDeadline) startTurnTimer(turnDeadline, turnDurationMs);
    else stopTurnTimer();
  }

  function beginMatch(payload) {
    stopQueueTimer();
    stopTurnTimer();

    state.view = 'match';
    state.room = null;
    state.matchId = payload.matchId;
    state.lastMatchId = payload.matchId;
    state.board = createBoard();
    state.yourSymbol = payload.yourSymbol;
    state.oppSymbol = payload.oppSymbol;
    state.yourTurn = Boolean(payload.yourTurn);
    state.ended = false;
    state.pendingMove = false;
    state.lastMove = null;
    state.movesCount = 0;
    state.canRematch = false;
    state.rematchPending = false;
    state.incomingRematch = false;
    state.series = payload.series || { self: 0, opponent: 0 };
    state.selfInfo = payload.self;
    state.oppInfo = payload.opponent;

    // Populate HUD
    const selfSym = $('#caro-self-sym');
    const oppSym = $('#caro-opp-sym');
    selfSym.textContent = state.yourSymbol;
    selfSym.className = `caro-symbol-badge ${state.yourSymbol === 'X' ? 'sym-x' : 'sym-o'}`;
    oppSym.textContent = state.oppSymbol;
    oppSym.className = `caro-symbol-badge ${state.oppSymbol === 'X' ? 'sym-x' : 'sym-o'}`;

    $('#caro-self-name').textContent = payload.self.username;
    $('#caro-self-sub').textContent = state.yourSymbol === 'X' ? 'Quân X · Đi trước' : 'Quân O · Đi sau';
    $('#caro-opp-name').textContent = payload.opponent.username;
    $('#caro-opp-sub').textContent = state.oppSymbol === 'X' ? 'Quân X · Đi trước' : 'Quân O · Đi sau';

    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#caro-self-avatar'), payload.self.avatar, payload.self.username);
      cfg.renderAvatarElement($('#caro-opp-avatar'), payload.opponent.avatar, payload.opponent.username);
    }

    $('#caro-info-moves').textContent = '0';
    $('#caro-info-last').textContent = '—';
    $('#caro-series-score').textContent = `${state.series.self} — ${state.series.opponent}`;
    $('#caro-result-banner').hidden = true;

    // Reset chat only when starting fresh against a different opponent (or first match of series)
    if (state.series.self === 0 && state.series.opponent === 0) {
      $('#caro-chat-messages').innerHTML = '<p class="caro-chat-empty">Gửi lời chào tới đối thủ của bạn!</p>';
    }

    syncView();
    buildBoardDom();
    startTurnTimer(payload.turnDeadline, payload.turnDurationMs);
    try { window.scrollTo(0, 0); } catch {}
  }

  function describeOutcomeReason(payload) {
    switch (payload.reason) {
      case 'five_in_row':
        return payload.outcome === 'win'
          ? `Bạn đã xếp đủ 5 quân ${state.yourSymbol} liên tiếp!`
          : `${payload.opponent.username} đã xếp đủ 5 quân ${state.oppSymbol} liên tiếp.`;
      case 'timeout':
        return payload.outcome === 'win'
          ? `${payload.opponent.username} đã hết thời gian suy nghĩ.`
          : 'Bạn đã hết 30 giây cho lượt đi.';
      case 'draw':
        return 'Toàn bộ bàn cờ 15×15 đã kín — ván đấu hòa!';
      case 'surrender':
        return payload.outcome === 'win'
          ? `${payload.opponent.username} đã đầu hàng.`
          : 'Bạn đã đầu hàng.';
      case 'opponent_left':
        return `${payload.opponent.username} đã rời trận đấu.`;
      default:
        return 'Ván đấu đã kết thúc.';
    }
  }

  function handleMatchOver(payload) {
    stopTurnTimer();
    clearPreview();
    state.ended = true;
    state.yourTurn = false;
    state.pendingMove = false;
    state.matchId = null;
    state.lastMatchId = payload.matchId;
    state.canRematch = Boolean(payload.canRematch);
    state.rematchPending = false;
    state.incomingRematch = false;
    if (payload.series) state.series = payload.series;

    if (Array.isArray(payload.winLine)) {
      for (const [wr, wc] of payload.winLine) {
        const cell = getCellEl(wr, wc);
        if (cell) cell.classList.add('is-win');
      }
    }

    $('#caro-series-score').textContent = `${state.series.self} — ${state.series.opponent}`;

    const banner = $('#caro-result-banner');
    banner.classList.remove('is-lose', 'is-draw');
    if (payload.outcome === 'win') {
      $('#caro-result-title').textContent = '★ CHIẾN THẮNG!';
      playWinSfx();
    } else if (payload.outcome === 'lose') {
      banner.classList.add('is-lose');
      $('#caro-result-title').textContent = 'THẤT BẠI!';
      playLoseSfx();
    } else {
      banner.classList.add('is-draw');
      $('#caro-result-title').textContent = 'HÒA NHAU!';
    }
    $('#caro-result-desc').textContent = describeOutcomeReason(payload);

    const notice = $('#caro-rematch-notice');
    notice.hidden = true;
    notice.textContent = '';

    const rematchBtn = $('#caro-btn-rematch');
    rematchBtn.hidden = !state.canRematch;
    rematchBtn.disabled = false;
    rematchBtn.textContent = 'Tái đấu (đổi lượt)';

    banner.hidden = false;
    syncBoardTurnClasses();

    if (payload.self && !payload.self.isGuest && cfg.onStatsUpdated) {
      cfg.onStatsUpdated({
        caroWins: payload.self.caroWins,
        caroLosses: payload.self.caroLosses,
      });
    }
    updateMyRecordHeader();
  }

  // ---------------- Chat ----------------
  function appendChat({ from, username, text, ts }) {
    const box = $('#caro-chat-messages');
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

    socket.on('caro_queue_joined', () => {
      state.view = 'searching';
      startQueueTimer();
      syncView();
    });

    socket.on('caro_queue_left', () => {
      if (state.view === 'searching') returnToLobby();
    });

    socket.on('caro_room_state', (roomData) => {
      state.view = 'room';
      state.room = roomData;
      renderRoom();
      syncView();
    });

    socket.on('caro_room_closed', ({ message }) => {
      state.room = null;
      if (state.view === 'room') returnToLobby();
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('caro_notice', ({ message }) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('caro_error', ({ message }) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('caro_match_start', (payload) => {
      beginMatch(payload);
    });

    socket.on('caro_move_made', (payload) => {
      if (!state.matchId || payload.matchId !== state.matchId) return;
      applyMove(payload);
    });

    socket.on('caro_match_over', (payload) => {
      handleMatchOver(payload);
    });

    socket.on('caro_chat', (payload) => {
      if (state.view === 'match') appendChat(payload);
    });

    socket.on('caro_rematch_waiting', ({ opponent }) => {
      state.rematchPending = true;
      const btn = $('#caro-btn-rematch');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang chờ đối thủ...';
      }
      if (cfg.toast) cfg.toast(`Đã gửi lời mời tái đấu tới ${opponent || 'đối thủ'}!`);
    });

    socket.on('caro_rematch_invite', ({ matchId, fromUsername }) => {
      if (state.lastMatchId !== matchId) return;
      state.incomingRematch = true;
      const notice = $('#caro-rematch-notice');
      if (notice) {
        notice.textContent = `${fromUsername} muốn tái đấu! Bấm "Chấp nhận tái đấu" để vào ván mới.`;
        notice.hidden = false;
      }
      const btn = $('#caro-btn-rematch');
      if (btn) {
        btn.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Chấp nhận tái đấu';
      }
    });

    socket.on('caro_rematch_declined', ({ byUsername }) => {
      state.rematchPending = false;
      const btn = $('#caro-btn-rematch');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Tái đấu (đổi lượt)';
      }
      if (cfg.toast) cfg.toast(`${byUsername || 'Đối thủ'} đã từ chối tái đấu.`);
    });

    socket.on('caro_rematch_unavailable', ({ message }) => {
      state.canRematch = false;
      state.rematchPending = false;
      state.incomingRematch = false;
      const btn = $('#caro-btn-rematch');
      if (btn) btn.hidden = true;
      const notice = $('#caro-rematch-notice');
      if (notice) notice.hidden = true;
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
        () => cfg.toast && cfg.toast(`Đã sao chép mã phòng Cờ Caro: ${code}`),
        () => cfg.toast && cfg.toast(`Mã phòng Cờ Caro: ${code}`)
      );
    } else if (cfg.toast) {
      cfg.toast(`Mã phòng Cờ Caro: ${code}`);
    }
  }

  function bindControls() {
    $('#caro-btn-queue').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('caro_join_queue');
    });

    $('#caro-btn-cancel-queue').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('caro_leave_queue');
      returnToLobby();
    });

    $('#caro-btn-create').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('caro_create_room');
    });

    $('#caro-join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#caro-code-input');
      const code = input ? input.value.trim().toUpperCase() : '';
      if (!code) {
        if (cfg.toast) cfg.toast('Vui lòng nhập mã phòng gồm 5 ký tự.');
        return;
      }
      const s = requireSocket();
      if (!s) return;
      s.emit('caro_join_room', { code });
    });

    $('#caro-room-code').addEventListener('click', copyRoomCode);
    $('#caro-btn-copy-code').addEventListener('click', copyRoomCode);

    $('#caro-room-kick').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('caro_kick_guest');
    });

    $('#caro-btn-leave-room').addEventListener('click', () => {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s) s.emit('caro_leave_room');
      returnToLobby();
    });

    $('#caro-btn-start-room').addEventListener('click', () => {
      const s = requireSocket();
      if (!s) return;
      s.emit('caro_start_room');
    });

    $('#caro-btn-surrender').addEventListener('click', () => {
      if (!state.matchId || state.ended) return;
      const doSurrender = () => {
        if (!state.matchId || state.ended) return;
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('caro_surrender', { matchId: state.matchId });
      };
      if (cfg.confirmSurrender) {
        cfg.confirmSurrender({
          title: 'Xác nhận đầu hàng Cờ Caro',
          desc: 'Bạn sẽ nhận kết quả thua và ván Cờ Caro kết thúc ngay lập tức.',
          confirmLabel: 'Đầu hàng',
          onConfirm: doSurrender,
        });
      } else {
        doSurrender();
      }
    });

    const btnConfirmMove = $('#caro-btn-confirm-move');
    if (btnConfirmMove) {
      btnConfirmMove.addEventListener('click', () => {
        if (!state.previewMove) return;
        submitMove(state.previewMove[0], state.previewMove[1]);
      });
    }

    const btnCancelPreview = $('#caro-btn-cancel-preview');
    if (btnCancelPreview) {
      btnCancelPreview.addEventListener('click', () => clearPreview());
    }

    $('#caro-btn-rematch').addEventListener('click', () => {
      if (!state.lastMatchId || state.rematchPending) return;
      const s = requireSocket();
      if (!s) return;
      if (state.incomingRematch) {
        s.emit('caro_respond_rematch', { matchId: state.lastMatchId, accept: true });
      } else {
        s.emit('caro_request_rematch', { matchId: state.lastMatchId });
      }
    });

    $('#caro-btn-back-lobby').addEventListener('click', () => {
      returnToLobby();
    });

    // Chat form with Vietnamese IME safety
    let composing = false;
    const chatInput = $('#caro-chat-input');
    chatInput.addEventListener('compositionstart', () => { composing = true; });
    chatInput.addEventListener('compositionend', () => { composing = false; });

    $('#caro-chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (composing || !state.matchId || state.ended) return;
      const text = chatInput.value.normalize('NFC').trim();
      if (!text) return;
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (!s) return;
      s.emit('caro_chat', { matchId: state.matchId, text });
      chatInput.value = '';
      chatInput.focus();
    });
  }

  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;
    bindControls();
    bindBoardPointerEvents();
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
      s.emit('caro_leave_room');
      returnToLobby();
    } else if (state.view === 'searching' && s) {
      s.emit('caro_leave_queue');
      returnToLobby();
    }
  }

  function isInActiveMatch() {
    return state.view === 'match' && !state.ended;
  }

  window.DrakenCaro = {
    init,
    onEnter,
    onLeave,
    bindSocket,
    isInActiveMatch,
    updateMyRecordHeader,
  };
})();
