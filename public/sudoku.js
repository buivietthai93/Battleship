(() => {
  const STORAGE_STATE = 'dg_sudoku_state_v1';
  const STORAGE_SOUND = 'dg_sudoku_sound_v1';
  const STORAGE_GUEST_BEST = 'dg_sudoku_guest_best_v1';
  const STORAGE_SEEN_IDS = 'dg_sudoku_seen_ids_v1';
  const MAX_MISTAKES = 3;

  const LEVEL_LABELS = {
    1: 'Dễ',
    2: 'Trung bình',
    3: 'Khó',
    4: 'Chuyên gia',
  };

  let cfg = {
    apiBase: () => window.location.origin,
    toast: () => {},
    createAvatarNode: null,
    renderAvatarElement: null,
    confirmSurrender: null,
    getSocket: () => null,
    getAccount: () => ({ token: null, username: null, isGuest: true, sudokuSummary: null }),
    onSummaryUpdated: () => {},
    isActiveScreen: () => false,
  };

  let initialized = false;
  let boundSocket = null;
  let audioCtx = null;
  let soundEnabled = localStorage.getItem(STORAGE_SOUND) !== 'off';
  let timerInterval = null;
  let submitting = false;
  let checkingMove = false;
  let requestingHint = false;
  let startingGame = false;

  // Mode tab: 'classic' (Tự chơi) | 'solo' (Solo 1v1)
  let activeTab = 'classic';

  // Classic single-player session state
  let session = {
    sessionId: null,
    puzzleId: null,
    level: 1,
    givens: new Array(81).fill(0),
    grid: new Array(81).fill(0),
    notes: new Array(81).fill(0),
    wrongCells: new Set(),
    verifiedCells: new Set(),
    mistakes: 0,
    maxMistakes: MAX_MISTAKES,
    failed: false,
    startedAtMs: 0,
    serverOffsetMs: 0,
    usedHint: false,
    completed: false,
    elapsedMs: 0,
    paused: false,
    selectedCell: 0,
    notesMode: false,
    undoStack: [],
    redoStack: [],
  };

  // Solo 1v1 state (mirrors 2048 Solo architecture)
  const solo = {
    view: 'lobby', // 'lobby' | 'room' | 'searching' | 'match' | 'result'
    selectedLevel: 1,
    room: null, // { code, level, isHost, self, opponent }
    queueLevel: 1,
    queueStartedAt: 0,
    queueTimerId: null,
    matchId: null,
    puzzleId: null,
    level: 1,
    givens: new Array(81).fill(0),
    grid: new Array(81).fill(0),
    notes: new Array(81).fill(0),
    solvedCells: new Set(),
    wrongCells: new Set(),
    undoStack: [],
    redoStack: [],
    selectedCell: 0,
    notesMode: false,
    mistakes: 0,
    maxMistakes: MAX_MISTAKES,
    filledCorrect: 0,
    totalEmpty: 0,
    locked: false,
    startedAt: 0,
    matchTimerId: null,
    countdownTimerId: null,
    self: null,
    opponent: null,
    oppFilled: 0,
    oppMistakes: 0,
    oppMask: '',
    lastMatchId: null,
    rematchPending: false,
    incomingRematch: false,
    canRematch: false,
  };

  // Active 3-tier hint state (Classic only)
  let activeHint = null;
  let activeLbLevel = 1;
  let guestStats = loadGuestStats();

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  // ---------------- Precomputed Row / Col / Box Peers ----------------
  const ROW_OF = new Uint8Array(81);
  const COL_OF = new Uint8Array(81);
  const BOX_OF = new Uint8Array(81);
  const PEERS = Array.from({ length: 81 }, () => []);

  for (let i = 0; i < 81; i++) {
    ROW_OF[i] = (i / 9) | 0;
    COL_OF[i] = i % 9;
    BOX_OF[i] = (((i / 9) | 0) / 3 | 0) * 3 + (((i % 9) / 3) | 0);
  }
  for (let i = 0; i < 81; i++) {
    const p = [];
    for (let j = 0; j < 81; j++) {
      if (i !== j && (ROW_OF[i] === ROW_OF[j] || COL_OF[i] === COL_OF[j] || BOX_OF[i] === BOX_OF[j])) {
        p.push(j);
      }
    }
    PEERS[i] = p;
  }

  function isInSoloMatch() {
    return activeTab === 'solo' && solo.view === 'match';
  }

  function isInSoloArena() {
    return activeTab === 'solo' && (solo.view === 'match' || solo.view === 'result');
  }

  function currentBoardState() {
    return isInSoloArena() ? solo : session;
  }

  // ---------------- Web Audio Synth SFX ----------------
  function ensureAudio() {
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

  function playTone(freq, dur, type = 'triangle', gainVal = 0.04, delay = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch {}
  }

  function playPlaceSfx() { playTone(460, 0.06, 'triangle', 0.04); }
  function playNoteSfx() { playTone(620, 0.04, 'sine', 0.025); }
  function playEraseSfx() { playTone(260, 0.055, 'sine', 0.03); }
  function playMistakeSfx() {
    playTone(190, 0.13, 'sawtooth', 0.045, 0);
    playTone(145, 0.16, 'sawtooth', 0.035, 0.08);
  }
  function playHintSfx() {
    playTone(540, 0.09, 'sine', 0.04, 0);
    playTone(720, 0.12, 'triangle', 0.04, 0.07);
  }
  function playBeep(high = false) {
    playTone(high ? 880 : 440, high ? 0.16 : 0.09, 'triangle', 0.05);
  }
  function playWinSfx() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      playTone(f, 0.22, 'triangle', 0.055, idx * 0.09);
    });
  }
  function playLoseSfx() {
    playTone(230, 0.18, 'sawtooth', 0.04, 0);
    playTone(170, 0.28, 'sawtooth', 0.035, 0.15);
  }

  // ---------------- Storage Helpers ----------------
  function loadGuestStats() {
    try {
      const raw = localStorage.getItem(STORAGE_GUEST_BEST);
      if (!raw) {
        return { totalSolved: 0, rankedSolved: 0, bestTimes: { 1: null, 2: null, 3: null, 4: null } };
      }
      const p = JSON.parse(raw);
      return {
        totalSolved: Number(p.totalSolved) || 0,
        rankedSolved: Number(p.rankedSolved) || 0,
        bestTimes: {
          1: p.bestTimes && p.bestTimes[1] ? Number(p.bestTimes[1]) : null,
          2: p.bestTimes && p.bestTimes[2] ? Number(p.bestTimes[2]) : null,
          3: p.bestTimes && p.bestTimes[3] ? Number(p.bestTimes[3]) : null,
          4: p.bestTimes && p.bestTimes[4] ? Number(p.bestTimes[4]) : null,
        },
      };
    } catch {
      return { totalSolved: 0, rankedSolved: 0, bestTimes: { 1: null, 2: null, 3: null, 4: null } };
    }
  }

  function saveGuestStats() {
    try {
      localStorage.setItem(STORAGE_GUEST_BEST, JSON.stringify(guestStats));
    } catch {}
  }

  function loadSeenIds() {
    try {
      const raw = localStorage.getItem(STORAGE_SEEN_IDS);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.slice(-250) : [];
    } catch {
      return [];
    }
  }

  function rememberSeenId(puzzleId) {
    if (!puzzleId) return;
    try {
      const list = loadSeenIds().filter((id) => id !== puzzleId);
      list.push(puzzleId);
      localStorage.setItem(STORAGE_SEEN_IDS, JSON.stringify(list.slice(-250)));
    } catch {}
  }

  function saveLocalSession() {
    if (!session.sessionId) return;
    try {
      const payload = {
        sessionId: session.sessionId,
        puzzleId: session.puzzleId,
        level: session.level,
        givens: session.givens,
        grid: session.grid,
        notes: session.notes,
        wrongCells: Array.from(session.wrongCells),
        verifiedCells: Array.from(session.verifiedCells),
        mistakes: session.mistakes,
        failed: session.failed,
        startedAtMs: session.startedAtMs,
        usedHint: session.usedHint,
        completed: session.completed,
        elapsedMs: session.elapsedMs,
        paused: session.paused,
        selectedCell: session.selectedCell,
        undoStack: session.undoStack.slice(-80),
        redoStack: session.redoStack.slice(-80),
      };
      localStorage.setItem(STORAGE_STATE, JSON.stringify(payload));
    } catch {}
  }

  function loadLocalSession() {
    try {
      const raw = localStorage.getItem(STORAGE_STATE);
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (!p || !p.sessionId || !Array.isArray(p.givens) || p.givens.length !== 81) return null;
      if (!Array.isArray(p.grid) || p.grid.length !== 81) return null;
      return p;
    } catch {
      return null;
    }
  }

  function clearLocalSession() {
    try {
      localStorage.removeItem(STORAGE_STATE);
    } catch {}
  }

  // ---------------- Formatting & Helpers ----------------
  function formatTime(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '—';
    const totalSec = Math.max(0, Math.floor(Number(ms) / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function getAuthHeaders() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    const headers = { 'Content-Type': 'application/json' };
    if (acc && acc.token) headers.Authorization = `Bearer ${acc.token}`;
    return headers;
  }

  function getConflictSet(gridArr) {
    const conflicts = new Set();
    for (let i = 0; i < 81; i++) {
      const v = gridArr[i];
      if (!v) continue;
      const peers = PEERS[i];
      for (let k = 0; k < peers.length; k++) {
        const j = peers[k];
        if (gridArr[j] === v) {
          conflicts.add(i);
          conflicts.add(j);
        }
      }
    }
    return conflicts;
  }

  function computeBaseCandidatesForCell(gridArr, cell) {
    if (gridArr[cell] !== 0) return 0;
    let used = 0;
    const peers = PEERS[cell];
    for (let k = 0; k < peers.length; k++) {
      const v = gridArr[peers[k]];
      if (v >= 1 && v <= 9) used |= 1 << (v - 1);
    }
    return 0x1ff & ~used;
  }

  function getElapsedMsNow() {
    if (isInSoloArena()) {
      if (!solo.startedAt) return 0;
      return Math.max(0, Date.now() - solo.startedAt);
    }
    if (session.completed || session.failed) return session.elapsedMs;
    if (!session.startedAtMs) return 0;
    const nowServer = Date.now() + session.serverOffsetMs;
    return Math.max(0, nowServer - session.startedAtMs);
  }

  function gridKeyString() {
    return session.grid.join('');
  }

  function setStatusBanner(msg, isError = false) {
    const el = $('#sdk-board-status');
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      el.classList.remove('is-error');
      return;
    }
    el.hidden = false;
    el.textContent = msg;
    el.classList.toggle('is-error', Boolean(isError));
  }

  // ---------------- Timers ----------------
  function startTimerLoop() {
    stopTimerLoop();
    const tick = () => {
      if (isInSoloArena()) return;
      const el = $('#sdk-timer');
      if (el) el.textContent = formatTime(getElapsedMsNow());
    };
    tick();
    timerInterval = setInterval(tick, 500);
  }

  function stopTimerLoop() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function stopSoloTimers() {
    clearInterval(solo.queueTimerId);
    clearInterval(solo.matchTimerId);
    clearInterval(solo.countdownTimerId);
    solo.queueTimerId = null;
    solo.matchTimerId = null;
    solo.countdownTimerId = null;
  }

  // ---------------- Undo / Redo ----------------
  function pushUndoSnapshot(st) {
    st.undoStack.push({
      grid: st.grid.slice(),
      notes: st.notes.slice(),
      wrongCells: Array.from(st.wrongCells),
      selectedCell: st.selectedCell,
    });
    if (st.undoStack.length > 150) st.undoStack.shift();
    st.redoStack = [];
  }

  function doUndo() {
    if (isInSoloMatch()) {
      if (solo.locked || !solo.undoStack.length) return;
      solo.redoStack.push({
        grid: solo.grid.slice(),
        notes: solo.notes.slice(),
        wrongCells: Array.from(solo.wrongCells),
        selectedCell: solo.selectedCell,
      });
      const prev = solo.undoStack.pop();
      // Preserve cells already verified correct on the server in Solo
      for (let i = 0; i < 81; i++) {
        if (solo.givens[i] === 0 && !solo.solvedCells.has(i)) {
          solo.grid[i] = prev.grid[i];
          solo.notes[i] = prev.notes[i];
        }
      }
      solo.wrongCells = new Set(prev.wrongCells.filter((c) => !solo.solvedCells.has(c)));
      if (typeof prev.selectedCell === 'number') solo.selectedCell = prev.selectedCell;
      playEraseSfx();
      renderAll();
      return;
    }

    if (activeTab !== 'classic' || session.paused || session.completed || session.failed || !session.undoStack.length) return;
    session.redoStack.push({
      grid: session.grid.slice(),
      notes: session.notes.slice(),
      wrongCells: Array.from(session.wrongCells),
      selectedCell: session.selectedCell,
    });
    const prev = session.undoStack.pop();
    session.grid = prev.grid.slice();
    session.notes = prev.notes.slice();
    session.wrongCells = new Set(prev.wrongCells || []);
    if (typeof prev.selectedCell === 'number') session.selectedCell = prev.selectedCell;
    clearActiveHint();
    setStatusBanner('');
    playEraseSfx();
    renderAll();
    saveLocalSession();
  }

  function doRedo() {
    if (isInSoloMatch()) {
      if (solo.locked || !solo.redoStack.length) return;
      solo.undoStack.push({
        grid: solo.grid.slice(),
        notes: solo.notes.slice(),
        wrongCells: Array.from(solo.wrongCells),
        selectedCell: solo.selectedCell,
      });
      const next = solo.redoStack.pop();
      for (let i = 0; i < 81; i++) {
        if (solo.givens[i] === 0 && !solo.solvedCells.has(i)) {
          solo.grid[i] = next.grid[i];
          solo.notes[i] = next.notes[i];
        }
      }
      solo.wrongCells = new Set(next.wrongCells.filter((c) => !solo.solvedCells.has(c)));
      if (typeof next.selectedCell === 'number') solo.selectedCell = next.selectedCell;
      playPlaceSfx();
      renderAll();
      return;
    }

    if (activeTab !== 'classic' || session.paused || session.completed || session.failed || !session.redoStack.length) return;
    session.undoStack.push({
      grid: session.grid.slice(),
      notes: session.notes.slice(),
      wrongCells: Array.from(session.wrongCells),
      selectedCell: session.selectedCell,
    });
    const next = session.redoStack.pop();
    session.grid = next.grid.slice();
    session.notes = next.notes.slice();
    session.wrongCells = new Set(next.wrongCells || []);
    if (typeof next.selectedCell === 'number') session.selectedCell = next.selectedCell;
    clearActiveHint();
    setStatusBanner('');
    playPlaceSfx();
    renderAll();
    saveLocalSession();
  }

  // ---------------- Board Mutations (Classic & Solo) ----------------
  async function inputDigit(digit) {
    if (isInSoloMatch()) {
      if (solo.locked || !solo.matchId) return;
      const idx = solo.selectedCell;
      if (idx < 0 || idx >= 81) return;
      if (solo.givens[idx] !== 0 || solo.solvedCells.has(idx)) return;

      const bit = 1 << (digit - 1);
      if (solo.notesMode) {
        if (solo.grid[idx] !== 0) return;
        pushUndoSnapshot(solo);
        solo.notes[idx] ^= bit;
        playNoteSfx();
        renderAll();
        return;
      }

      if (solo.grid[idx] === digit && solo.wrongCells.has(idx)) {
        // Toggle off existing wrong digit locally
        pushUndoSnapshot(solo);
        solo.grid[idx] = 0;
        solo.wrongCells.delete(idx);
        playEraseSfx();
        renderAll();
        return;
      }

      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (!s || !s.connected) {
        if (cfg.toast) cfg.toast('Mất kết nối máy chủ!');
        return;
      }
      s.emit('ssdk_move', { matchId: solo.matchId, cell: idx, digit });
      return;
    }

    if (activeTab !== 'classic') return;
    if (!session.sessionId || session.paused || session.completed || session.failed || checkingMove) return;
    const idx = session.selectedCell;
    if (idx < 0 || idx >= 81) return;
    if (session.givens[idx] !== 0) return;

    const bit = 1 << (digit - 1);

    if (session.notesMode) {
      if (session.grid[idx] !== 0) return;
      pushUndoSnapshot(session);
      session.notes[idx] ^= bit;
      playNoteSfx();
      renderAll();
      saveLocalSession();
      return;
    }

    if (session.grid[idx] === digit) {
      // Toggle off digit locally (does not add mistake)
      pushUndoSnapshot(session);
      session.grid[idx] = 0;
      session.wrongCells.delete(idx);
      clearActiveHint();
      setStatusBanner('');
      playEraseSfx();
      renderAll();
      saveLocalSession();
      return;
    }

    // Server-verified move to enforce max 3 mistakes (4th mistake = lose) without ever sending solution to client
    checkingMove = true;
    try {
      const res = await fetch(`${cfg.apiBase()}/api/games/sudoku/move`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          sessionId: session.sessionId,
          cell: idx,
          digit,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === 'SESSION_FAILED') {
          session.mistakes = data.mistakes || MAX_MISTAKES + 1;
          session.failed = true;
          stopTimerLoop();
          clearLocalSession();
          renderAll();
        } else if (cfg.toast) {
          cfg.toast(data.error || 'Không kiểm tra được nước đi.');
        }
        return;
      }

      pushUndoSnapshot(session);
      session.grid[idx] = digit;
      session.notes[idx] = 0;
      session.mistakes = Number(data.mistakes) || 0;
      clearActiveHint();

      if (data.correct) {
        session.wrongCells.delete(idx);
        session.verifiedCells.add(idx);
        const peers = PEERS[idx];
        for (let k = 0; k < peers.length; k++) {
          session.notes[peers[k]] &= ~bit;
        }
        setStatusBanner('');
        playPlaceSfx();
        renderAll();
        saveLocalSession();

        if (session.grid.every((v) => v >= 1 && v <= 9) && session.wrongCells.size === 0) {
          submitSolution();
        }
      } else {
        session.wrongCells.add(idx);
        if (data.failed) {
          session.failed = true;
          session.paused = false;
          session.elapsedMs = data.elapsedMs || getElapsedMsNow();
          stopTimerLoop();
          clearLocalSession();
          setStatusBanner('');
          playLoseSfx();
          const desc = $('#sdk-lose-desc');
          if (desc) {
            desc.textContent = `Bạn đã sai lượt thứ ${session.mistakes} (tối đa ${MAX_MISTAKES} lượt sai). Ván chơi kết thúc!`;
          }
          renderAll();
        } else {
          playMistakeSfx();
          const left = Math.max(0, MAX_MISTAKES - session.mistakes);
          setStatusBanner(
            left > 0
              ? `Sai số! Lỗi ${session.mistakes}/${MAX_MISTAKES} (còn ${left} lượt sai nữa, sai lượt thứ 4 sẽ thua).`
              : `Sai số! Lỗi ${session.mistakes}/${MAX_MISTAKES} — Cẩn thận, sai thêm 1 lượt nữa là thua ngay!`,
            true
          );
          renderAll();
          saveLocalSession();
        }
      }
    } catch {
      if (cfg.toast) cfg.toast('Lỗi kết nối máy chủ khi kiểm tra số.');
    } finally {
      checkingMove = false;
    }
  }

  function eraseSelectedCell() {
    if (isInSoloMatch()) {
      if (solo.locked) return;
      const idx = solo.selectedCell;
      if (idx < 0 || idx >= 81) return;
      if (solo.givens[idx] !== 0 || solo.solvedCells.has(idx)) return;
      if (solo.grid[idx] === 0 && solo.notes[idx] === 0) return;
      pushUndoSnapshot(solo);
      solo.grid[idx] = 0;
      solo.notes[idx] = 0;
      solo.wrongCells.delete(idx);
      playEraseSfx();
      renderAll();
      return;
    }

    if (activeTab !== 'classic' || !session.sessionId || session.paused || session.completed || session.failed) return;
    const idx = session.selectedCell;
    if (idx < 0 || idx >= 81) return;
    if (session.givens[idx] !== 0) return;
    if (session.grid[idx] === 0 && session.notes[idx] === 0) return;

    pushUndoSnapshot(session);
    session.grid[idx] = 0;
    session.notes[idx] = 0;
    session.wrongCells.delete(idx);
    clearActiveHint();
    setStatusBanner('');
    playEraseSfx();
    renderAll();
    saveLocalSession();
  }

  function toggleNotesMode() {
    if (isInSoloMatch()) {
      if (solo.locked) return;
      solo.notesMode = !solo.notesMode;
      renderToolbar();
      return;
    }
    if (session.paused || session.completed || session.failed) return;
    session.notesMode = !session.notesMode;
    renderToolbar();
  }

  function setPaused(nextPaused) {
    if (isInSoloArena()) return; // No pause in Solo 1v1
    if (!session.sessionId || session.completed || session.failed) return;
    session.paused = Boolean(nextPaused);
    renderOverlays();
    renderToolbar();
    saveLocalSession();
  }

  // ---------------- Classic Server API Calls ----------------
  async function startNewGame(level = session.level) {
    if (startingGame || isInSoloMatch()) return;
    const lvl = Math.min(4, Math.max(1, Number(level) || 1));
    startingGame = true;
    setLoadingOverlay(true);
    clearActiveHint();
    setStatusBanner('');

    try {
      const res = await fetch(`${cfg.apiBase()}/api/games/sudoku/start`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ level: lvl, seenPuzzleIds: loadSeenIds() }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (cfg.toast) cfg.toast(data.error || 'Không thể khởi tạo ván Sudoku mới.');
        return;
      }

      const startMs = new Date(data.startedAt).getTime();
      session = {
        sessionId: data.sessionId,
        puzzleId: data.puzzleId,
        level: data.level,
        givens: data.puzzle.slice(),
        grid: data.puzzle.slice(),
        notes: new Array(81).fill(0),
        wrongCells: new Set(),
        verifiedCells: new Set(),
        mistakes: 0,
        maxMistakes: data.maxMistakes || MAX_MISTAKES,
        failed: false,
        startedAtMs: Number.isFinite(startMs) ? startMs : Date.now(),
        serverOffsetMs: Number.isFinite(startMs) ? startMs - Date.now() : 0,
        usedHint: false,
        completed: false,
        elapsedMs: 0,
        paused: false,
        selectedCell: Math.max(0, data.puzzle.findIndex((v) => v === 0)),
        notesMode: false,
        undoStack: [],
        redoStack: [],
      };

      activeLbLevel = data.level;
      rememberSeenId(data.puzzleId);
      saveLocalSession();
      startTimerLoop();
      renderAll();
      refreshLeaderboard(activeLbLevel);
    } catch {
      if (cfg.toast) cfg.toast('Không kết nối được máy chủ để tạo ván Sudoku.');
    } finally {
      startingGame = false;
      setLoadingOverlay(false);
    }
  }

  async function restoreOrStartGame() {
    const saved = loadLocalSession();
    if (saved && saved.sessionId && !saved.completed && !saved.failed) {
      setLoadingOverlay(true);
      try {
        const res = await fetch(
          `${cfg.apiBase()}/api/games/sudoku/session/${encodeURIComponent(saved.sessionId)}`,
          { headers: getAuthHeaders() }
        );
        if (res.ok) {
          const srv = await res.json();
          if (!srv.completed && !srv.failed) {
            const startMs = new Date(srv.startedAt).getTime();
            const srvNow = srv.serverNow ? new Date(srv.serverNow).getTime() : Date.now();
            session = {
              sessionId: srv.sessionId,
              puzzleId: srv.puzzleId,
              level: srv.level,
              givens: srv.puzzle.slice(),
              grid: saved.grid.slice(),
              notes: Array.isArray(saved.notes) && saved.notes.length === 81
                ? saved.notes.slice()
                : new Array(81).fill(0),
              wrongCells: new Set(Array.isArray(saved.wrongCells) ? saved.wrongCells : []),
              verifiedCells: new Set(Array.isArray(saved.verifiedCells) ? saved.verifiedCells : []),
              mistakes: Number(srv.mistakes) || 0,
              maxMistakes: srv.maxMistakes || MAX_MISTAKES,
              failed: false,
              startedAtMs: Number.isFinite(startMs) ? startMs : saved.startedAtMs,
              serverOffsetMs: Number.isFinite(srvNow) ? srvNow - Date.now() : 0,
              usedHint: Boolean(srv.usedHint || saved.usedHint),
              completed: false,
              elapsedMs: 0,
              paused: Boolean(saved.paused),
              selectedCell: Number.isInteger(saved.selectedCell) ? saved.selectedCell : 0,
              notesMode: false,
              undoStack: Array.isArray(saved.undoStack) ? saved.undoStack : [],
              redoStack: Array.isArray(saved.redoStack) ? saved.redoStack : [],
            };
            for (let i = 0; i < 81; i++) {
              if (session.givens[i] !== 0) session.grid[i] = session.givens[i];
            }
            activeLbLevel = session.level;
            startTimerLoop();
            renderAll();
            setLoadingOverlay(false);
            return;
          }
        }
      } catch {
      } finally {
        setLoadingOverlay(false);
      }
    }
    await startNewGame(session.level || 1);
  }

  async function submitSolution() {
    if (submitting || !session.sessionId || session.completed || session.failed || isInSoloArena()) return;
    const conflicts = getConflictSet(session.grid);
    if (conflicts.size > 0 || session.wrongCells.size > 0) {
      setStatusBanner('Lưới đang có ô sai hoặc trùng luật. Hãy sửa trước khi nộp.', true);
      playMistakeSfx();
      return;
    }
    if (session.grid.some((v) => v < 1 || v > 9)) {
      setStatusBanner('Lưới vẫn còn ô trống, chưa thể hoàn thành.', true);
      return;
    }

    submitting = true;
    try {
      const res = await fetch(`${cfg.apiBase()}/api/games/sudoku/submit`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          sessionId: session.sessionId,
          grid: session.grid,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.code === 'INCORRECT_SOLUTION') {
          setStatusBanner(
            'Lưới đã điền đầy nhưng vẫn còn ô chưa chính xác. Hãy kiểm tra lại hoặc dùng Gợi ý để tìm ô sai!',
            true
          );
          playMistakeSfx();
        } else {
          setStatusBanner(data.error || 'Không thể xác nhận bài làm.', true);
        }
        renderToolbar();
        return;
      }

      session.completed = true;
      session.paused = false;
      session.elapsedMs = data.elapsedMs;
      session.usedHint = Boolean(data.usedHint);
      clearActiveHint();
      setStatusBanner('');
      stopTimerLoop();
      clearLocalSession();
      playWinSfx();

      if (data.isGuest) {
        guestStats.totalSolved += 1;
        if (!data.usedHint) {
          guestStats.rankedSolved += 1;
          const prev = guestStats.bestTimes[session.level];
          if (prev === null || data.elapsedMs < prev) {
            guestStats.bestTimes[session.level] = data.elapsedMs;
          }
        }
        saveGuestStats();
      }

      if (data.summary && cfg.onSummaryUpdated) {
        cfg.onSummaryUpdated(data.summary);
      } else if (cfg.onSummaryUpdated) {
        cfg.onSummaryUpdated(null);
      }

      renderWinOverlay(data);
      renderAll();
      refreshLeaderboard(session.level);
    } catch {
      setStatusBanner('Lỗi kết nối máy chủ khi nộp bài. Hãy thử lại.', true);
    } finally {
      submitting = false;
    }
  }

  // ---------------- 3-Tier Hint Logic (Classic ONLY) ----------------
  function clearActiveHint() {
    activeHint = null;
    renderHintPanel();
  }

  async function requestHintTier1() {
    if (isInSoloArena() || activeTab !== 'classic') return; // Strictly no hints in Solo!
    if (requestingHint || !session.sessionId || session.paused || session.completed || session.failed) return;

    if (activeHint && activeHint.gridKey === gridKeyString()) {
      renderHintPanel();
      renderBoard();
      return;
    }

    requestingHint = true;
    try {
      const res = await fetch(`${cfg.apiBase()}/api/games/sudoku/hint`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          sessionId: session.sessionId,
          grid: session.grid,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (cfg.toast) cfg.toast(data.error || 'Không lấy được gợi ý lúc này.');
        return;
      }

      if (data.usedHint) {
        session.usedHint = true;
        saveLocalSession();
      }

      if (data.alreadySolved) {
        submitSolution();
        return;
      }

      activeHint = {
        gridKey: gridKeyString(),
        tier: 1,
        data,
      };
      playHintSfx();
      renderToolbar();
      renderHintPanel();
      renderBoard();
    } catch {
      if (cfg.toast) cfg.toast('Không kết nối được máy chủ để lấy gợi ý.');
    } finally {
      requestingHint = false;
    }
  }

  function advanceHintToTier2() {
    if (!activeHint) return;
    activeHint.tier = 2;
    playHintSfx();
    renderHintPanel();
    renderBoard();
  }

  function applyHintTier3() {
    if (!activeHint || session.paused || session.completed || session.failed || isInSoloArena()) return;
    const data = activeHint.data;

    if (data.hasWrongCells && data.tier3 && Array.isArray(data.tier3.clearCells)) {
      pushUndoSnapshot(session);
      for (const cell of data.tier3.clearCells) {
        if (session.givens[cell] === 0) {
          session.grid[cell] = 0;
          session.wrongCells.delete(cell);
        }
      }
      if (data.tier3.clearCells.length) {
        session.selectedCell = data.tier3.clearCells[0];
      }
      clearActiveHint();
      setStatusBanner('');
      playEraseSfx();
      renderAll();
      saveLocalSession();
      if (cfg.toast) cfg.toast('Đã xóa các ô điền sai để bạn tiếp tục suy luận.');
      return;
    }

    const step = data.step;
    if (!step) return;

    pushUndoSnapshot(session);

    if (step.action === 'place' && Array.isArray(step.placements)) {
      for (const p of step.placements) {
        if (session.givens[p.cell] === 0) {
          session.grid[p.cell] = p.digit;
          session.notes[p.cell] = 0;
          session.wrongCells.delete(p.cell);
          session.verifiedCells.add(p.cell);
          const bit = 1 << (p.digit - 1);
          const peers = PEERS[p.cell];
          for (let k = 0; k < peers.length; k++) {
            session.notes[peers[k]] &= ~bit;
          }
          session.selectedCell = p.cell;
        }
      }
      playPlaceSfx();
    } else if (step.action === 'eliminate' && Array.isArray(step.eliminations)) {
      for (const e of step.eliminations) {
        if (session.grid[e.cell] !== 0) continue;
        let removeMask = 0;
        for (const d of e.digits) removeMask |= 1 << (d - 1);
        if (session.notes[e.cell] === 0) {
          session.notes[e.cell] = computeBaseCandidatesForCell(session.grid, e.cell);
        }
        session.notes[e.cell] &= ~removeMask;
      }
      if (step.eliminations.length) {
        session.selectedCell = step.eliminations[0].cell;
      }
      playNoteSfx();
      if (cfg.toast) cfg.toast('Đã áp dụng bước loại ứng viên vào ghi chú!');
    }

    clearActiveHint();
    setStatusBanner('');
    renderAll();
    saveLocalSession();

    if (session.grid.every((v) => v >= 1 && v <= 9) && session.wrongCells.size === 0) {
      const conflicts = getConflictSet(session.grid);
      if (conflicts.size === 0) submitSolution();
    }
  }

  // ---------------- Solo 1v1 Flow & Socket Events ----------------
  function requireSocket() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (!s || !s.connected) {
      if (cfg.toast) cfg.toast('Chưa kết nối được máy chủ. Vui lòng thử lại sau vài giây.');
      return null;
    }
    bindSocket(s);
    return s;
  }

  function renderRoomCodeTiles(code) {
    const container = $('#sdk-solo-room-code');
    const chars = String(code || '-----').padEnd(5, '-').slice(0, 5).split('');
    if (container) {
      container.innerHTML = chars.map((ch) => `<span class="code-tile">${ch}</span>`).join('');
    }
    const inline = $('#sdk-room-code-inline');
    if (inline) inline.textContent = code || '-----';
  }

  function renderSoloRoom() {
    const r = solo.room;
    if (!r) return;

    renderRoomCodeTiles(r.code);
    $('#sdk-room-self-name').textContent = r.self.username;
    $('#sdk-room-self-role').textContent = r.isHost ? 'CHỦ PHÒNG · BẠN' : 'BẠN';
    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#sdk-room-self-avatar'), r.self.avatar, r.self.username);
    }

    $$('#sdk-room-level-switch .g2048-room-mode-btn').forEach((btn) => {
      const lvl = Number(btn.dataset.roomLevel);
      btn.classList.toggle('active', lvl === r.level);
      btn.disabled = !r.isHost;
    });

    const waitSlot = $('#sdk-room-wait-slot');
    const oppCard = $('#sdk-room-opp-card');
    const kickBtn = $('#sdk-room-kick');
    const startBtn = $('#sdk-solo-start-room');
    const leaveBtn = $('#sdk-solo-leave-room');
    const statusText = $('#sdk-room-status-text');

    if (r.opponent) {
      waitSlot.hidden = true;
      oppCard.hidden = false;
      $('#sdk-room-opp-name').textContent = r.opponent.username;
      $('#sdk-room-opp-role').textContent = r.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG';
      if (cfg.renderAvatarElement) {
        cfg.renderAvatarElement($('#sdk-room-opp-avatar'), r.opponent.avatar, r.opponent.username);
      }
      kickBtn.hidden = !r.isHost;
      $('#sdk-room-heading').textContent = 'SẴN SÀNG THI ĐẤU SUDOKU';
      $('#sdk-room-sub').textContent = r.isHost
        ? 'Đối thủ đã vào phòng. Chọn độ khó rồi bấm "Bắt đầu trận đấu"!'
        : `Độ khó hiện tại: ${LEVEL_LABELS[r.level] || 'Dễ'}. Đang chờ chủ phòng bắt đầu...`;
      statusText.textContent = r.isHost
        ? 'Đã đủ 2 người chơi — sẵn sàng bắt đầu (2/2)'
        : 'Đang chờ chủ phòng bắt đầu trận đấu (2/2)';
    } else {
      waitSlot.hidden = false;
      oppCard.hidden = true;
      kickBtn.hidden = true;
      $('#sdk-room-heading').textContent = 'CHỜ ĐỐI THỦ VÀO PHÒNG';
      $('#sdk-room-sub').textContent = 'Gửi mã phòng bên phải cho bạn bè để cùng giải 1 đề Sudoku.';
      statusText.textContent = 'Cần đủ 2 người chơi để bắt đầu (1/2)';
    }

    if (r.isHost) {
      leaveBtn.textContent = 'Hủy phòng';
      startBtn.hidden = false;
      startBtn.disabled = !r.opponent;
    } else {
      leaveBtn.textContent = 'Rời phòng';
      startBtn.hidden = true;
    }
  }

  function returnToSoloLobby() {
    stopSoloTimers();
    solo.view = 'lobby';
    solo.room = null;
    solo.matchId = null;
    solo.locked = false;
    solo.rematchPending = false;
    solo.incomingRematch = false;
    solo.canRematch = false;
    setStatusBanner('');
    syncSectionVisibility();
  }

  function switchTab(nextTab) {
    const target = nextTab === 'solo' ? 'solo' : 'classic';
    if (target === activeTab) return;

    if (isInSoloMatch()) {
      if (cfg.toast) cfg.toast('Hãy hoàn thành hoặc đầu hàng trận Solo hiện tại trước khi chuyển chế độ.');
      return;
    }

    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (activeTab === 'solo') {
      if (solo.view === 'room' && s) s.emit('ssdk_leave_room');
      if (solo.view === 'searching' && s) s.emit('ssdk_leave_queue');
      returnToSoloLobby();
    }

    activeTab = target;
    clearActiveHint();
    setStatusBanner('');

    if (activeTab === 'classic') {
      if (!session.sessionId) restoreOrStartGame();
      else {
        if (!session.completed && !session.failed) startTimerLoop();
        renderAll();
      }
    } else {
      stopTimerLoop();
      solo.view = 'lobby';
    }

    syncSectionVisibility();
  }

  function startSoloQueueTimer() {
    clearInterval(solo.queueTimerId);
    solo.queueStartedAt = Date.now();
    const el = $('#sdk-solo-queue-timer');
    if (el) el.textContent = '00:00';
    solo.queueTimerId = setInterval(() => {
      if (el) el.textContent = formatTime(Date.now() - solo.queueStartedAt);
    }, 500);
  }

  function beginSoloMatch(payload) {
    stopSoloTimers();
    stopTimerLoop();
    clearActiveHint();
    setStatusBanner('');

    activeTab = 'solo';
    solo.view = 'match';
    solo.room = null;
    solo.matchId = payload.matchId;
    solo.lastMatchId = payload.matchId;
    solo.puzzleId = payload.puzzleId;
    solo.level = payload.level;
    solo.givens = payload.puzzle.slice();
    solo.grid = payload.puzzle.slice();
    solo.notes = new Array(81).fill(0);
    solo.solvedCells = new Set();
    solo.wrongCells = new Set();
    solo.undoStack = [];
    solo.redoStack = [];
    solo.selectedCell = Math.max(0, payload.puzzle.findIndex((v) => v === 0));
    solo.notesMode = false;
    solo.mistakes = 0;
    solo.maxMistakes = payload.maxMistakes || MAX_MISTAKES;
    solo.filledCorrect = 0;
    solo.totalEmpty = payload.totalEmpty || payload.puzzle.filter((v) => v === 0).length;
    solo.self = payload.self;
    solo.opponent = payload.opponent;
    solo.oppFilled = 0;
    solo.oppMistakes = 0;
    solo.oppMask = payload.initialOppMask || '';
    solo.rematchPending = false;
    solo.incomingRematch = false;
    solo.canRematch = false;

    const countdownMs = Math.max(0, Number(payload.countdownMs) || 3000);
    solo.locked = countdownMs > 0;
    solo.startedAt = Date.now() + countdownMs;

    // Populate Solo HUD
    $('#sdk-hud-self-name').textContent = solo.self.username;
    $('#sdk-hud-opp-name').textContent = solo.opponent.username;
    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#sdk-hud-self-avatar'), solo.self.avatar, solo.self.username);
      cfg.renderAvatarElement($('#sdk-hud-opp-avatar'), solo.opponent.avatar, solo.opponent.username);
    }
    $('#sdk-hud-mode').textContent = `SOLO · ${(LEVEL_LABELS[solo.level] || '').toUpperCase()} · KHÔNG GỢI Ý`;
    $('#sdk-solo-puzzle-code').textContent = `Đề chung: ${solo.puzzleId}`;
    $('#sdk-solo-timer').textContent = '00:00';

    const cdOv = $('#sdk-overlay-countdown');
    const cdNum = $('#sdk-countdown-num');
    $('#sdk-countdown-mode').textContent = `SOLO SUDOKU · ${(LEVEL_LABELS[solo.level] || '').toUpperCase()}`;

    syncSectionVisibility();
    renderAll();
    renderOpponentMiniGrid(solo.oppMask);
    updateSoloHudStats();

    if (countdownMs > 0) {
      cdOv.hidden = false;
      let sec = Math.ceil(countdownMs / 1000);
      cdNum.textContent = String(sec);
      playBeep(false);
      solo.countdownTimerId = setInterval(() => {
        sec -= 1;
        if (sec > 0) {
          cdNum.textContent = String(sec);
          playBeep(false);
        } else {
          clearInterval(solo.countdownTimerId);
          solo.countdownTimerId = null;
          cdOv.hidden = true;
          solo.locked = false;
          solo.startedAt = Date.now();
          playBeep(true);
          startSoloMatchTimer();
        }
      }, 1000);
    } else {
      cdOv.hidden = true;
      solo.locked = false;
      solo.startedAt = Date.now();
      startSoloMatchTimer();
    }
  }

  function startSoloMatchTimer() {
    clearInterval(solo.matchTimerId);
    const hudTimer = $('#sdk-solo-timer');
    const stripTimer = $('#sdk-timer');
    const tick = () => {
      const txt = formatTime(Date.now() - solo.startedAt);
      if (hudTimer) hudTimer.textContent = txt;
      if (stripTimer) stripTimer.textContent = txt;
    };
    tick();
    solo.matchTimerId = setInterval(tick, 500);
  }

  function renderOpponentMiniGrid(maskStr) {
    const host = $('#sdk-opp-mini-grid');
    if (!host) return;
    if (host.children.length !== 81) {
      host.innerHTML = '';
      for (let i = 0; i < 81; i++) {
        const div = document.createElement('div');
        div.className = 'sdk-opp-mini-cell';
        host.appendChild(div);
      }
    }
    for (let i = 0; i < 81; i++) {
      const ch = maskStr ? maskStr[i] : '0';
      const cell = host.children[i];
      cell.className = 'sdk-opp-mini-cell';
      if (ch === '2') cell.classList.add('is-given');
      else if (ch === '1') cell.classList.add('is-solved');
    }
  }

  function updateSoloHudStats() {
    if (!isInSoloArena()) return;
    $('#sdk-hud-self-progress').textContent = `${solo.filledCorrect}/${solo.totalEmpty} ô`;
    $('#sdk-hud-opp-progress').textContent = `${solo.oppFilled}/${solo.totalEmpty} ô`;

    const selfErrEl = $('#sdk-hud-self-mistakes');
    const oppErrEl = $('#sdk-hud-opp-mistakes');
    if (selfErrEl) {
      selfErrEl.textContent = `Lỗi ${solo.mistakes}/${solo.maxMistakes}`;
      selfErrEl.className = 'sdk-hud-err-pill' + (solo.mistakes >= 3 ? ' is-danger' : solo.mistakes >= 2 ? ' is-warn' : '');
    }
    if (oppErrEl) {
      oppErrEl.textContent = `Lỗi ${solo.oppMistakes}/${solo.maxMistakes}`;
      oppErrEl.className = 'sdk-hud-err-pill' + (solo.oppMistakes >= 3 ? ' is-danger' : solo.oppMistakes >= 2 ? ' is-warn' : '');
    }

    const diffEl = $('#sdk-solo-diff');
    if (diffEl) {
      diffEl.classList.remove('is-leading', 'is-trailing');
      const diff = solo.filledCorrect - solo.oppFilled;
      if (diff > 0) {
        diffEl.textContent = `Bạn đang dẫn trước +${diff} ô đúng!`;
        diffEl.classList.add('is-leading');
      } else if (diff < 0) {
        diffEl.textContent = `Đang kém đối thủ ${Math.abs(diff)} ô đúng`;
        diffEl.classList.add('is-trailing');
      } else {
        diffEl.textContent = 'Hai bên đang ngang bằng số ô đúng!';
      }
    }
  }

  function showSoloResult(payload) {
    stopSoloTimers();
    solo.view = 'result';
    solo.locked = true;
    solo.matchId = null;
    solo.lastMatchId = payload.matchId;
    solo.canRematch = Boolean(payload.canRematch);
    solo.rematchPending = false;
    solo.incomingRematch = false;

    const won = payload.outcome === 'win';
    const badge = $('#sdk-solo-res-badge');
    const title = $('#sdk-solo-res-title');
    const reasonEl = $('#sdk-solo-res-reason');

    if (won) playWinSfx();
    else playLoseSfx();

    badge.textContent = won ? '★ CHIẾN THẮNG SOLO ★' : 'KẾT QUẢ SOLO';
    badge.classList.toggle('is-lose', !won);
    title.textContent = won ? 'BẠN ĐÃ THẮNG!' : 'BẠN ĐÃ THUA!';

    const rMap = {
      solved: won
        ? `Bạn đã giải xong toàn bộ đề trong ${formatTime(payload.elapsedMs)} trước đối thủ!`
        : `${payload.opponent.username} đã giải xong toàn bộ đề trước bạn!`,
      opponent_mistakes: won
        ? `${payload.opponent.username} đã sai lượt thứ 4 (quá giới hạn 3 lỗi)!`
        : 'Bạn đã sai lượt thứ 4 (vượt quá giới hạn 3 lượt sai)!',
      surrender: won ? `${payload.opponent.username} đã đầu hàng.` : 'Bạn đã đầu hàng.',
      opponent_left: won ? `${payload.opponent.username} đã rời trận đấu.` : 'Bạn đã rời trận đấu.',
    };
    reasonEl.textContent = rMap[payload.reason] || 'Trận đấu đã kết thúc.';

    $('#sdk-res-self-name').textContent = payload.self.username;
    $('#sdk-res-self-prog').textContent = `${payload.self.filledCorrect}/${payload.totalEmpty} ô`;
    $('#sdk-res-self-meta').textContent = `Lỗi ${payload.self.mistakes}/${payload.maxMistakes}`;

    $('#sdk-res-opp-name').textContent = payload.opponent.username;
    $('#sdk-res-opp-prog').textContent = `${payload.opponent.filledCorrect}/${payload.totalEmpty} ô`;
    $('#sdk-res-opp-meta').textContent = `Lỗi ${payload.opponent.mistakes}/${payload.maxMistakes}`;

    const rematchBtn = $('#sdk-solo-rematch');
    if (rematchBtn) {
      rematchBtn.hidden = !solo.canRematch;
      rematchBtn.disabled = false;
      rematchBtn.textContent = 'Tái đấu';
    }
    const notice = $('#sdk-solo-rematch-notice');
    if (notice) notice.hidden = true;

    setStatusBanner('');
    syncSectionVisibility();
    renderAll();
  }

  function bindSocket(socket) {
    if (!socket || boundSocket === socket) return;
    boundSocket = socket;

    socket.on('ssdk_error', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('ssdk_notice', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('ssdk_room_state', (roomState) => {
      activeTab = 'solo';
      solo.view = 'room';
      solo.room = roomState;
      renderSoloRoom();
      syncSectionVisibility();
    });

    socket.on('ssdk_room_closed', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
      returnToSoloLobby();
    });

    socket.on('ssdk_queue_joined', ({ level } = {}) => {
      activeTab = 'solo';
      solo.view = 'searching';
      solo.queueLevel = level || 1;
      $('#sdk-queue-level-label').textContent = `ĐANG TÌM ĐỐI THỦ · SUDOKU ${(LEVEL_LABELS[solo.queueLevel] || '').toUpperCase()}`;
      startSoloQueueTimer();
      syncSectionVisibility();
    });

    socket.on('ssdk_queue_left', () => {
      if (solo.view === 'searching') returnToSoloLobby();
    });

    socket.on('ssdk_match_start', (payload) => {
      beginSoloMatch(payload);
    });

    socket.on('ssdk_move_result', (res) => {
      if (!solo.matchId || res.matchId !== solo.matchId) return;
      const idx = res.cell;
      const digit = res.digit;
      const bit = 1 << (digit - 1);

      solo.mistakes = Number(res.mistakes) || 0;
      solo.filledCorrect = Number(res.filledCorrect) || 0;

      if (res.correct) {
        solo.solvedCells.add(idx);
        solo.wrongCells.delete(idx);
        solo.grid[idx] = digit;
        solo.notes[idx] = 0;
        const peers = PEERS[idx];
        for (let k = 0; k < peers.length; k++) {
          solo.notes[peers[k]] &= ~bit;
        }
        setStatusBanner('');
        playPlaceSfx();
      } else {
        pushUndoSnapshot(solo);
        solo.grid[idx] = digit;
        solo.notes[idx] = 0;
        solo.wrongCells.add(idx);
        playMistakeSfx();
        if (!res.failed) {
          const left = Math.max(0, solo.maxMistakes - solo.mistakes);
          setStatusBanner(
            left > 0
              ? `Sai số! Lỗi ${solo.mistakes}/${solo.maxMistakes} (còn ${left} lượt sai, sai lượt thứ 4 sẽ thua ngay).`
              : `Sai số! Lỗi ${solo.mistakes}/${solo.maxMistakes} — Sai thêm 1 lượt nữa là thua ngay!`,
            true
          );
        }
      }

      updateSoloHudStats();
      renderAll();
    });

    socket.on('ssdk_opponent_update', (upd) => {
      if (!solo.matchId || upd.matchId !== solo.matchId) return;
      solo.oppFilled = Number(upd.filledCorrect) || 0;
      solo.oppMistakes = Number(upd.mistakes) || 0;
      if (typeof upd.progressMask === 'string') {
        solo.oppMask = upd.progressMask;
        renderOpponentMiniGrid(solo.oppMask);
      }
      updateSoloHudStats();
    });

    socket.on('ssdk_match_over', (payload) => {
      showSoloResult(payload);
    });

    socket.on('ssdk_rematch_waiting', ({ opponent } = {}) => {
      solo.rematchPending = true;
      const btn = $('#sdk-solo-rematch');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang chờ đối thủ...';
      }
      if (cfg.toast) cfg.toast(`Đã gửi lời mời tái đấu tới ${opponent || 'đối thủ'}!`);
    });

    socket.on('ssdk_rematch_invite', ({ matchId, fromUsername } = {}) => {
      if (solo.lastMatchId !== matchId) return;
      solo.incomingRematch = true;
      const notice = $('#sdk-solo-rematch-notice');
      if (notice) {
        notice.textContent = `${fromUsername} muốn tái đấu đề mới! Bấm "Chấp nhận tái đấu" để bắt đầu ngay.`;
        notice.hidden = false;
      }
      const btn = $('#sdk-solo-rematch');
      if (btn) {
        btn.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Chấp nhận tái đấu';
      }
    });

    socket.on('ssdk_rematch_declined', ({ byUsername } = {}) => {
      solo.rematchPending = false;
      const btn = $('#sdk-solo-rematch');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Tái đấu';
      }
      if (cfg.toast) cfg.toast(`${byUsername || 'Đối thủ'} đã từ chối tái đấu.`);
    });

    socket.on('ssdk_rematch_unavailable', ({ message } = {}) => {
      solo.canRematch = false;
      solo.rematchPending = false;
      solo.incomingRematch = false;
      const btn = $('#sdk-solo-rematch');
      if (btn) btn.hidden = true;
      const notice = $('#sdk-solo-rematch-notice');
      if (notice) notice.hidden = true;
      if (message && cfg.toast) cfg.toast(message);
    });
  }

  // ---------------- Leaderboard & Stats ----------------
  async function refreshLeaderboard(level = activeLbLevel) {
    activeLbLevel = Math.min(4, Math.max(1, Number(level) || 1));
    $$('#sdk-lb-tabs .sdk-lb-tab').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.lbLevel) === activeLbLevel);
    });

    const host = $('#sdk-leaderboard');
    if (!host) return;

    try {
      const res = await fetch(
        `${cfg.apiBase()}/api/games/sudoku/leaderboard?level=${activeLbLevel}&limit=10`
      );
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data.leaderboard) ? data.leaderboard : [];
      renderLeaderboardRows(host, rows);
    } catch {}
  }

  function renderLeaderboardRows(container, rows) {
    container.innerHTML = '';
    if (!rows.length) {
      const p = document.createElement('p');
      p.className = 'g2048-lb-empty';
      p.textContent = `Chưa có kỷ lục xếp hạng ở mức ${LEVEL_LABELS[activeLbLevel]}. Hãy hoàn thành không dùng gợi ý để đứng đầu!`;
      container.appendChild(p);
      return;
    }

    const acc = cfg.getAccount ? cfg.getAccount() : {};
    const myName = acc && acc.username;

    rows.forEach((entry, idx) => {
      const row = document.createElement('div');
      row.className = `g2048-lb-row${myName && entry.username === myName ? ' is-me' : ''}`;

      const left = document.createElement('div');
      left.className = 'g2048-lb-left';

      const rank = document.createElement('span');
      rank.className = `g2048-lb-rank${idx < 3 ? ` rank-${idx + 1}` : ''}`;
      rank.textContent = `#${idx + 1}`;
      left.appendChild(rank);

      if (cfg.createAvatarNode) {
        left.appendChild(cfg.createAvatarNode(entry.avatar, entry.username, 'avatar-xs'));
      }

      const name = document.createElement('span');
      name.className = 'g2048-lb-name';
      name.textContent = entry.username;
      left.appendChild(name);

      const right = document.createElement('div');
      right.className = 'g2048-lb-right';

      const timeEl = document.createElement('span');
      timeEl.className = 'g2048-lb-score';
      timeEl.textContent = formatTime(entry.bestTimeMs);
      right.appendChild(timeEl);

      row.append(left, right);
      container.appendChild(row);
    });
  }

  function getEffectiveSummary() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    if (acc && acc.token && acc.sudokuSummary) {
      return acc.sudokuSummary;
    }
    return guestStats;
  }

  // ---------------- Visibility & Rendering ----------------
  function syncSectionVisibility() {
    const isSolo = activeTab === 'solo';
    const inSoloArena = isSolo && (solo.view === 'match' || solo.view === 'result');

    $('#sdk-tab-classic').classList.toggle('active', !isSolo);
    $('#sdk-tab-classic').setAttribute('aria-selected', String(!isSolo));
    $('#sdk-tab-solo').classList.toggle('active', isSolo);
    $('#sdk-tab-solo').setAttribute('aria-selected', String(isSolo));

    $('#sdk-level-tabs').hidden = isSolo;
    $('#sdk-solo-panel').hidden = !isSolo || inSoloArena;
    $('#sdk-solo-lobby').hidden = solo.view !== 'lobby';
    $('#sdk-solo-room').hidden = solo.view !== 'room';
    $('#sdk-solo-searching').hidden = solo.view !== 'searching';

    $('#sdk-solo-hud').hidden = !inSoloArena;
    $('#sdk-arena').hidden = isSolo && !inSoloArena;
    $('#sdk-classic-side').hidden = inSoloArena;
    $('#sdk-solo-side').hidden = !inSoloArena;

    // Hide classic-only buttons & Hint button in Solo 1v1
    const btnPause = $('#sdk-btn-pause');
    const btnNew = $('#sdk-btn-new');
    const btnHint = $('#sdk-btn-hint');
    const actionsBar = $('#sdk-actions-bar');
    const surrenderBtn = $('#sdk-solo-surrender');

    if (btnPause) btnPause.hidden = inSoloArena;
    if (btnNew) btnNew.hidden = inSoloArena;
    if (btnHint) btnHint.hidden = inSoloArena;
    if (actionsBar) actionsBar.classList.toggle('is-solo-bar', inSoloArena);
    if (surrenderBtn) surrenderBtn.hidden = !(isSolo && solo.view === 'match');

    const screen = $('#screen-sudoku');
    if (screen) {
      const wasSolo = screen.classList.contains('sdk-in-solo-match');
      screen.classList.toggle('sdk-in-solo-match', inSoloArena);
      if (inSoloArena && !wasSolo) {
        try { window.scrollTo(0, 0); } catch {}
      }
    }

    renderOverlays();
    renderToolbar();
    renderHintPanel();
  }

  function buildBoardDom() {
    const board = $('#sdk-board');
    if (!board || board.children.length === 81) return;
    board.innerHTML = '';

    for (let i = 0; i < 81; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sdk-cell';
      btn.dataset.index = String(i);
      btn.dataset.row = String(ROW_OF[i]);
      btn.dataset.col = String(COL_OF[i]);
      btn.setAttribute('aria-label', `Hàng ${ROW_OF[i] + 1} cột ${COL_OF[i] + 1}`);
      btn.addEventListener('click', () => {
        if (isInSoloArena()) {
          if (solo.locked || solo.view !== 'match') return;
          solo.selectedCell = i;
          renderBoard();
          return;
        }
        if (session.paused || session.completed || session.failed) return;
        session.selectedCell = i;
        renderBoard();
      });
      board.appendChild(btn);
    }
  }

  function renderBoard() {
    const board = $('#sdk-board');
    if (!board || board.children.length !== 81) return;

    const st = currentBoardState();
    const inSolo = isInSoloArena();
    const conflicts = getConflictSet(st.grid);
    const sel = st.selectedCell;
    const selVal = sel >= 0 && sel < 81 ? st.grid[sel] : 0;
    const selRow = sel >= 0 ? ROW_OF[sel] : -1;
    const selCol = sel >= 0 ? COL_OF[sel] : -1;
    const selBox = sel >= 0 ? BOX_OF[sel] : -1;

    // Hint visual highlight sets (Classic only, Tier 2+)
    const hintFocus = new Set();
    const hintRelated = new Set();
    const hintElimMap = new Map();
    const hintWrong = new Set();
    const hintColor0 = new Set();
    const hintColor1 = new Set();

    if (!inSolo && activeHint && activeHint.tier >= 2) {
      const d = activeHint.data;
      if (d.hasWrongCells && Array.isArray(d.wrongCells)) {
        for (const c of d.wrongCells) hintWrong.add(c);
      } else if (d.step) {
        const step = d.step;
        (step.relatedCells || []).forEach((c) => hintRelated.add(c));
        (step.focusCells || []).forEach((c) => hintFocus.add(c));
        (step.eliminations || []).forEach((e) => hintElimMap.set(e.cell, new Set(e.digits)));
        if (step.colorGroups) {
          (step.colorGroups.color0 || []).forEach((c) => hintColor0.add(c));
          (step.colorGroups.color1 || []).forEach((c) => hintColor1.add(c));
        }
      }
    }

    for (let i = 0; i < 81; i++) {
      const cellEl = board.children[i];
      const val = st.grid[i];
      const isGiven = st.givens[i] !== 0;
      const isSelected = i === sel;
      const isPeer =
        !isSelected &&
        sel >= 0 &&
        (ROW_OF[i] === selRow || COL_OF[i] === selCol || BOX_OF[i] === selBox);
      const isSameNum = selVal > 0 && val === selVal && !isSelected;
      const isConflict = conflicts.has(i);
      const isWrongMove = st.wrongCells && st.wrongCells.has(i);
      const isLockedCorrect = inSolo && solo.solvedCells.has(i);

      cellEl.className = 'sdk-cell';
      if (isGiven) cellEl.classList.add('is-given');
      else if (val > 0) cellEl.classList.add('is-user');
      if (isLockedCorrect) cellEl.classList.add('is-locked-correct');

      if (isPeer) cellEl.classList.add('is-peer');
      if (isSameNum) cellEl.classList.add('is-same-num');
      if (isSelected) cellEl.classList.add('is-selected');
      if (isConflict) cellEl.classList.add('is-conflict');
      if (isWrongMove) cellEl.classList.add('is-wrong-move');

      if (hintRelated.has(i)) cellEl.classList.add('is-hint-related');
      if (hintColor0.has(i)) cellEl.classList.add('is-hint-color0');
      if (hintColor1.has(i)) cellEl.classList.add('is-hint-color1');
      if (hintFocus.has(i)) cellEl.classList.add('is-hint-focus');
      if (hintElimMap.has(i)) cellEl.classList.add('is-hint-elim');
      if (hintWrong.has(i)) cellEl.classList.add('is-hint-wrong');

      if (val > 0) {
        if (cellEl.textContent !== String(val) || cellEl.firstElementChild) {
          cellEl.textContent = String(val);
        }
        cellEl.setAttribute(
          'aria-label',
          `Hàng ${ROW_OF[i] + 1} cột ${COL_OF[i] + 1}, số ${val}${isGiven ? ' (cho sẵn)' : ''}${isWrongMove ? ', sai' : isConflict ? ', bị trùng' : ''}`
        );
      } else {
        const noteMask = st.notes[i];
        const elimDigits = hintElimMap.get(i);
        if (noteMask !== 0 || elimDigits) {
          const gridDiv = document.createElement('div');
          gridDiv.className = 'sdk-notes-grid';
          for (let d = 1; d <= 9; d++) {
            const sp = document.createElement('span');
            sp.className = 'sdk-note-num';
            const hasNote = (noteMask & (1 << (d - 1))) !== 0;
            const isElim = elimDigits && elimDigits.has(d);
            if (hasNote || isElim) {
              sp.textContent = String(d);
              if (selVal === d) sp.classList.add('is-match');
              if (isElim) sp.classList.add('is-elim-mark');
            }
            gridDiv.appendChild(sp);
          }
          cellEl.innerHTML = '';
          cellEl.appendChild(gridDiv);
        } else {
          cellEl.textContent = '';
        }
        cellEl.setAttribute('aria-label', `Hàng ${ROW_OF[i] + 1} cột ${COL_OF[i] + 1}, ô trống`);
      }
    }
  }

  function renderNumpad() {
    const st = currentBoardState();
    const counts = new Uint8Array(10);
    for (let i = 0; i < 81; i++) {
      const v = st.grid[i];
      if (v >= 1 && v <= 9 && (!st.wrongCells || !st.wrongCells.has(i))) {
        counts[v]++;
      }
    }

    $$('#sdk-numpad .sdk-num-btn').forEach((btn) => {
      const d = Number(btn.dataset.digit);
      const rem = Math.max(0, 9 - counts[d]);
      const remEl = btn.querySelector('.sdk-num-rem');
      if (remEl) remEl.textContent = rem > 0 ? `còn ${rem}` : 'đủ';
      btn.classList.toggle('is-complete', rem === 0);
    });
  }

  function renderToolbar() {
    const inSolo = isInSoloArena();
    const st = currentBoardState();

    $$('#sdk-level-tabs .sdk-level-tab').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.level) === session.level);
    });

    const timerPill = $('#sdk-timer-pill');
    if (timerPill) timerPill.classList.toggle('is-paused', !inSolo && session.paused);
    const timerEl = $('#sdk-timer');
    if (timerEl) timerEl.textContent = formatTime(getElapsedMsNow());

    // Mistakes pill (both Classic & Solo)
    const mistakesPill = $('#sdk-mistakes-pill');
    const mistakesText = $('#sdk-mistakes-text');
    const curMistakes = st.mistakes || 0;
    const maxM = st.maxMistakes || MAX_MISTAKES;
    if (mistakesText) {
      mistakesText.innerHTML = `<span class="sdk-hide-xs">Lỗi: </span>${curMistakes}/${maxM}`;
    }
    if (mistakesPill) {
      mistakesPill.classList.toggle('is-warn', curMistakes === 2);
      mistakesPill.classList.toggle('is-danger', curMistakes >= 3);
    }

    const hintBadge = $('#sdk-hint-badge');
    if (hintBadge) hintBadge.hidden = inSolo || !session.usedHint;

    const btnPause = $('#sdk-btn-pause');
    if (btnPause && !inSolo) {
      btnPause.innerHTML = session.paused
        ? '▶<span class="sdk-hide-xs"> Tiếp tục</span>'
        : '⏸<span class="sdk-hide-xs"> Tạm dừng</span>';
      btnPause.setAttribute('aria-label', session.paused ? 'Tiếp tục chơi' : 'Tạm dừng');
      btnPause.disabled = !session.sessionId || session.completed || session.failed;
    }

    const soundLabel = $('#sdk-sound-label');
    if (soundLabel) {
      soundLabel.innerHTML = soundEnabled
        ? '🔊<span class="sdk-hide-xs"> Âm</span>'
        : '🔇<span class="sdk-hide-xs"> Tắt</span>';
    }

    const btnUndo = $('#sdk-btn-undo');
    const btnRedo = $('#sdk-btn-redo');
    const btnNotes = $('#sdk-btn-notes');
    const btnHint = $('#sdk-btn-hint');
    const btnSubmit = $('#sdk-btn-submit');

    const disabledActions = inSolo
      ? (solo.locked || solo.view !== 'match')
      : (session.paused || session.completed || session.failed);

    if (btnUndo) btnUndo.disabled = disabledActions || st.undoStack.length === 0;
    if (btnRedo) btnRedo.disabled = disabledActions || st.redoStack.length === 0;
    if (btnNotes) {
      btnNotes.classList.toggle('is-active', st.notesMode);
      btnNotes.setAttribute('aria-pressed', String(st.notesMode));
    }
    if (btnHint) {
      btnHint.disabled = inSolo || !session.sessionId || disabledActions || requestingHint;
    }

    if (btnSubmit) {
      const isFull = !inSolo && session.grid.every((v) => v >= 1 && v <= 9);
      btnSubmit.hidden = !isFull || session.completed || session.failed || session.paused;
    }

    const codeEl = $('#sdk-puzzle-code');
    if (codeEl) codeEl.textContent = session.puzzleId ? `Đề: ${session.puzzleId}` : '—';
  }

  function renderHintPanel() {
    const panel = $('#sdk-hint-panel');
    if (!panel) return;
    if (isInSoloArena() || activeTab !== 'classic' || !activeHint) {
      panel.hidden = true;
      return;
    }

    panel.hidden = false;
    const d = activeHint.data;
    const techEl = $('#sdk-hint-tech');
    const areaEl = $('#sdk-hint-area');
    const explainEl = $('#sdk-hint-explain');
    const btnTier2 = $('#sdk-hint-btn-tier2');
    const btnTier3 = $('#sdk-hint-btn-tier3');

    if (d.hasWrongCells) {
      techEl.textContent = d.tier1.technique;
      areaEl.textContent = d.tier1.areaLabel;
      explainEl.textContent = d.tier2.explanation;
      explainEl.hidden = activeHint.tier < 2;
      btnTier2.hidden = activeHint.tier >= 2;
      btnTier3.textContent = 'Nấc 3: Xóa các ô sai';
      btnTier3.hidden = false;
      return;
    }

    const st = d.step;
    techEl.textContent = st.techniqueVi || st.technique;
    areaEl.textContent = st.areaLabel || 'Toàn bàn cờ';
    explainEl.textContent = st.explanation || '';
    explainEl.hidden = activeHint.tier < 2;
    btnTier2.hidden = activeHint.tier >= 2;
    btnTier3.textContent = st.action === 'place' ? 'Nấc 3: Điền số này' : 'Nấc 3: Loại ứng viên';
    btnTier3.hidden = false;
  }

  function renderOverlays() {
    const inSolo = isInSoloArena();
    const pauseOv = $('#sdk-overlay-pause');
    const winOv = $('#sdk-overlay-win');
    const loseOv = $('#sdk-overlay-lose');
    const soloResOv = $('#sdk-overlay-solo-result');
    const cdOv = $('#sdk-overlay-countdown');

    if (pauseOv) pauseOv.hidden = inSolo || !session.paused || session.completed || session.failed;
    if (winOv) winOv.hidden = inSolo || !session.completed;
    if (loseOv) loseOv.hidden = inSolo || !session.failed;
    if (soloResOv) soloResOv.hidden = !(activeTab === 'solo' && solo.view === 'result');
    if (cdOv && !inSolo) cdOv.hidden = true;
  }

  function setLoadingOverlay(show) {
    const ov = $('#sdk-overlay-loading');
    if (ov) ov.hidden = !show;
  }

  function renderWinOverlay(result) {
    const timeEl = $('#sdk-win-time');
    const lvlEl = $('#sdk-win-level');
    const noteEl = $('#sdk-win-rank-note');
    if (timeEl) timeEl.textContent = formatTime(result.elapsedMs);
    if (lvlEl) lvlEl.textContent = LEVEL_LABELS[result.level] || `Mức ${result.level}`;
    if (noteEl) {
      if (result.isGuest) {
        noteEl.textContent = result.usedHint
          ? 'Đã hoàn thành (dùng gợi ý). Đăng nhập tài khoản để lưu thành tích lâu dài!'
          : 'Đang chơi khách: kỷ lục lưu trên trình duyệt. Đăng nhập để ghi danh bảng xếp hạng!';
      } else if (result.usedHint) {
        noteEl.textContent = 'Ván chơi đã được lưu vào hồ sơ của bạn (không tính vào bảng xếp hạng do có dùng gợi ý).';
      } else if (result.isNewBest) {
        noteEl.textContent = '★ Kỷ lục thời gian mới của bạn ở mức độ này — đã cập nhật bảng xếp hạng!';
      } else {
        noteEl.textContent = 'Kết quả hợp lệ đã được lưu và xếp hạng trên bảng xếp hạng DrakenGame.';
      }
    }
  }

  function renderStatsSidebar() {
    const summary = getEffectiveSummary();
    const totalEl = $('#sdk-stat-total');
    const rankedEl = $('#sdk-stat-ranked');
    const bestEl = $('#sdk-stat-best-cur');
    const syncNote = $('#sdk-sync-note');

    if (totalEl) totalEl.textContent = String(summary.totalSolved || 0);
    if (rankedEl) rankedEl.textContent = String(summary.rankedSolved || 0);
    if (bestEl) {
      const bestCur = summary.bestTimes ? summary.bestTimes[session.level] : null;
      bestEl.textContent = formatTime(bestCur);
    }

    if (syncNote) {
      const acc = cfg.getAccount ? cfg.getAccount() : {};
      syncNote.textContent = acc && acc.token
        ? 'Thành tích được lưu vào tài khoản DrakenGame. Chỉ ván không dùng gợi ý mới vào bảng xếp hạng.'
        : 'Đang chơi khách: thành tích lưu trên trình duyệt. Đăng nhập để lên bảng xếp hạng!';
    }
  }

  function renderAll() {
    buildBoardDom();
    renderBoard();
    renderNumpad();
    renderToolbar();
    renderHintPanel();
    renderOverlays();
    renderStatsSidebar();
  }

  // ---------------- Keyboard Input ----------------
  function isModalOrInputFocused() {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
      return true;
    }
    const modals = ['#avatar-modal', '#invite-modal', '#surrender-modal', '#rematch-modal'];
    return modals.some((sel) => {
      const el = $(sel);
      return el && !el.hidden;
    });
  }

  function onKeyDown(e) {
    if (!cfg.isActiveScreen || !cfg.isActiveScreen()) return;
    if (isModalOrInputFocused()) return;

    if (activeTab === 'solo') {
      if (solo.view !== 'match' || solo.locked) return;
    } else {
      if (session.paused || session.completed || session.failed) return;
    }

    const st = currentBoardState();
    const key = e.key;

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (key === 'z' || key === 'Z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
        return;
      }
      if (key === 'y' || key === 'Y') {
        e.preventDefault();
        doRedo();
        return;
      }
      return;
    }

    if (key >= '1' && key <= '9') {
      e.preventDefault();
      inputDigit(Number(key));
      return;
    }

    if (key === 'Backspace' || key === 'Delete' || key === '0') {
      e.preventDefault();
      eraseSelectedCell();
      return;
    }

    if (key === 'n' || key === 'N') {
      e.preventDefault();
      toggleNotesMode();
      return;
    }

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      e.preventDefault();
      let r = ROW_OF[st.selectedCell];
      let c = COL_OF[st.selectedCell];
      if (key === 'ArrowUp') r = (r + 8) % 9;
      else if (key === 'ArrowDown') r = (r + 1) % 9;
      else if (key === 'ArrowLeft') c = (c + 8) % 9;
      else if (key === 'ArrowRight') c = (c + 1) % 9;
      st.selectedCell = r * 9 + c;
      renderBoard();
    }
  }

  // ---------------- Bind UI Events ----------------
  function copySoloRoomCode() {
    const code = solo.room && solo.room.code;
    if (!code) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(
        () => cfg.toast && cfg.toast(`Đã sao chép mã phòng Solo Sudoku: ${code}`),
        () => cfg.toast && cfg.toast(`Mã phòng Solo Sudoku: ${code}`)
      );
    } else if (cfg.toast) {
      cfg.toast(`Mã phòng Solo Sudoku: ${code}`);
    }
  }

  function bindControls() {
    // Mode tabs (Tự chơi vs Solo 1v1)
    $$('.sdk-mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.sdkMode));
    });

    // Classic level tabs
    $$('#sdk-level-tabs .sdk-level-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvl = Number(btn.dataset.level);
        if (lvl === session.level && session.sessionId && !session.completed && !session.failed) return;
        startNewGame(lvl);
      });
    });

    // Numpad
    $$('#sdk-numpad .sdk-num-btn').forEach((btn) => {
      btn.addEventListener('click', () => inputDigit(Number(btn.dataset.digit)));
    });

    // Shared board action buttons
    const btnUndo = $('#sdk-btn-undo');
    const btnRedo = $('#sdk-btn-redo');
    const btnErase = $('#sdk-btn-erase');
    const btnNotes = $('#sdk-btn-notes');
    const btnHint = $('#sdk-btn-hint');
    const btnNew = $('#sdk-btn-new');
    const btnWinNew = $('#sdk-btn-win-new');
    const btnLoseNew = $('#sdk-btn-lose-new');
    const btnPause = $('#sdk-btn-pause');
    const btnResume = $('#sdk-btn-resume');
    const btnSound = $('#sdk-btn-sound');
    const btnSubmit = $('#sdk-btn-submit');
    const btnRefreshLb = $('#sdk-btn-refresh-lb');

    if (btnUndo) btnUndo.addEventListener('click', doUndo);
    if (btnRedo) btnRedo.addEventListener('click', doRedo);
    if (btnErase) btnErase.addEventListener('click', eraseSelectedCell);
    if (btnNotes) btnNotes.addEventListener('click', toggleNotesMode);
    if (btnHint) btnHint.addEventListener('click', requestHintTier1);
    if (btnNew) btnNew.addEventListener('click', () => startNewGame(session.level));
    if (btnWinNew) btnWinNew.addEventListener('click', () => startNewGame(session.level));
    if (btnLoseNew) btnLoseNew.addEventListener('click', () => startNewGame(session.level));
    if (btnPause) btnPause.addEventListener('click', () => setPaused(!session.paused));
    if (btnResume) btnResume.addEventListener('click', () => setPaused(false));
    if (btnSubmit) btnSubmit.addEventListener('click', submitSolution);
    if (btnRefreshLb) btnRefreshLb.addEventListener('click', () => refreshLeaderboard(activeLbLevel));

    if (btnSound) {
      btnSound.addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        localStorage.setItem(STORAGE_SOUND, soundEnabled ? 'on' : 'off');
        renderToolbar();
        if (soundEnabled) playNoteSfx();
      });
    }

    // Hint panel buttons
    const btnTier2 = $('#sdk-hint-btn-tier2');
    const btnTier3 = $('#sdk-hint-btn-tier3');
    const btnHintClose = $('#sdk-hint-btn-close');
    if (btnTier2) btnTier2.addEventListener('click', advanceHintToTier2);
    if (btnTier3) btnTier3.addEventListener('click', applyHintTier3);
    if (btnHintClose) {
      btnHintClose.addEventListener('click', () => {
        clearActiveHint();
        renderBoard();
      });
    }

    // Leaderboard level tabs
    $$('#sdk-lb-tabs .sdk-lb-tab').forEach((btn) => {
      btn.addEventListener('click', () => refreshLeaderboard(Number(btn.dataset.lbLevel)));
    });

    // Solo lobby level picker
    $$('#sdk-solo-level-picker .sdk-solo-lvl-card').forEach((card) => {
      card.addEventListener('click', () => {
        solo.selectedLevel = Number(card.dataset.soloLevel) || 1;
        $$('#sdk-solo-level-picker .sdk-solo-lvl-card').forEach((c) => {
          c.classList.toggle('active', Number(c.dataset.soloLevel) === solo.selectedLevel);
        });
      });
    });

    // Solo create / queue / join
    const btnSoloCreate = $('#sdk-solo-create');
    if (btnSoloCreate) {
      btnSoloCreate.addEventListener('click', () => {
        const s = requireSocket();
        if (!s) return;
        s.emit('ssdk_create_room', { level: solo.selectedLevel });
      });
    }

    const btnSoloQueue = $('#sdk-solo-queue');
    if (btnSoloQueue) {
      btnSoloQueue.addEventListener('click', () => {
        const s = requireSocket();
        if (!s) return;
        s.emit('ssdk_join_queue', { level: solo.selectedLevel });
      });
    }

    const btnCancelQueue = $('#sdk-solo-cancel-queue');
    if (btnCancelQueue) {
      btnCancelQueue.addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('ssdk_leave_queue');
        returnToSoloLobby();
      });
    }

    const joinForm = $('#sdk-solo-join-form');
    if (joinForm) {
      joinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const codeEl = $('#sdk-solo-code-input');
        const code = codeEl ? codeEl.value.trim().toUpperCase() : '';
        if (!code) {
          if (cfg.toast) cfg.toast('Vui lòng nhập mã phòng gồm 5 ký tự.');
          return;
        }
        const s = requireSocket();
        if (!s) return;
        s.emit('ssdk_join_room', { code });
      });
    }

    // Solo room controls
    const roomCodeEl = $('#sdk-solo-room-code');
    const btnCopyCode = $('#sdk-solo-copy-code');
    if (roomCodeEl) roomCodeEl.addEventListener('click', copySoloRoomCode);
    if (btnCopyCode) btnCopyCode.addEventListener('click', copySoloRoomCode);

    $$('#sdk-room-level-switch .g2048-room-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!solo.room || !solo.room.isHost) return;
        const s = requireSocket();
        if (!s) return;
        s.emit('ssdk_set_level', { level: Number(btn.dataset.roomLevel) });
      });
    });

    const btnKick = $('#sdk-room-kick');
    if (btnKick) {
      btnKick.addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('ssdk_kick_guest');
      });
    }

    const btnLeaveRoom = $('#sdk-solo-leave-room');
    if (btnLeaveRoom) {
      btnLeaveRoom.addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('ssdk_leave_room');
        returnToSoloLobby();
      });
    }

    const btnStartRoom = $('#sdk-solo-start-room');
    if (btnStartRoom) {
      btnStartRoom.addEventListener('click', () => {
        const s = requireSocket();
        if (!s) return;
        s.emit('ssdk_start_room');
      });
    }

    // Solo match surrender & rematch
    const btnSurrender = $('#sdk-solo-surrender');
    if (btnSurrender) {
      btnSurrender.addEventListener('click', () => {
        if (!solo.matchId) return;
        const doSurrender = () => {
          if (!solo.matchId) return;
          const s = cfg.getSocket ? cfg.getSocket() : null;
          if (s) s.emit('ssdk_surrender', { matchId: solo.matchId });
        };
        if (cfg.confirmSurrender) {
          cfg.confirmSurrender({
            title: 'Xác nhận đầu hàng Sudoku Solo',
            desc: 'Bạn sẽ nhận kết quả thua và trận đấu Sudoku Solo kết thúc ngay lập tức.',
            confirmLabel: 'Đầu hàng',
            onConfirm: doSurrender,
          });
        } else {
          doSurrender();
        }
      });
    }

    const btnRematch = $('#sdk-solo-rematch');
    if (btnRematch) {
      btnRematch.addEventListener('click', () => {
        if (!solo.lastMatchId || solo.rematchPending) return;
        const s = requireSocket();
        if (!s) return;
        if (solo.incomingRematch) {
          s.emit('ssdk_respond_rematch', { matchId: solo.lastMatchId, accept: true });
        } else {
          s.emit('ssdk_request_rematch', { matchId: solo.lastMatchId });
        }
      });
    }

    const btnSoloBack = $('#sdk-solo-back');
    if (btnSoloBack) {
      btnSoloBack.addEventListener('click', () => returnToSoloLobby());
    }

    // Unlock Web Audio AudioContext on first user touch/pointer gesture (iOS Safari & Chrome Mobile)
    const unlockAudioOnce = () => {
      ensureAudio();
      document.removeEventListener('pointerdown', unlockAudioOnce);
      document.removeEventListener('touchstart', unlockAudioOnce);
    };
    document.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
    document.addEventListener('touchstart', unlockAudioOnce, { passive: true });

    // Prevent accidental scroll/pull-to-refresh when dragging inside the wooden board on iOS
    const boardStage = document.querySelector('.sdk-board-stage');
    if (boardStage) {
      boardStage.addEventListener('touchmove', (e) => {
        if (e.touches.length === 1) e.preventDefault();
      }, { passive: false });
    }

    document.addEventListener('keydown', onKeyDown);
  }

  // ---------------- Lifecycle ----------------
  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;
    buildBoardDom();
    bindControls();
    syncSectionVisibility();
    renderStatsSidebar();
  }

  function onEnter() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (s) bindSocket(s);

    if (activeTab === 'classic') {
      if (!session.sessionId) {
        restoreOrStartGame();
      } else {
        if (!session.completed && !session.failed) startTimerLoop();
        renderAll();
      }
    }
    syncSectionVisibility();
    refreshLeaderboard(activeLbLevel);
  }

  function onLeave() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (activeTab === 'solo' && solo.view === 'room' && s) {
      s.emit('ssdk_leave_room');
      returnToSoloLobby();
    } else if (activeTab === 'solo' && solo.view === 'searching' && s) {
      s.emit('ssdk_leave_queue');
      returnToSoloLobby();
    }
    stopTimerLoop();
    saveLocalSession();
  }

  function syncAccount() {
    renderStatsSidebar();
    refreshLeaderboard(activeLbLevel);
  }

  function isInActiveSoloMatch() {
    return activeTab === 'solo' && solo.view === 'match';
  }

  function getBestSummaryForHub() {
    const sum = getEffectiveSummary();
    const validTimes = Object.values(sum.bestTimes || {}).filter((t) => typeof t === 'number' && t > 0);
    return {
      totalSolved: sum.totalSolved || 0,
      fastestMs: validTimes.length ? Math.min(...validTimes) : null,
    };
  }

  window.DrakenSudoku = {
    init,
    onEnter,
    onLeave,
    bindSocket,
    syncAccount,
    refreshLeaderboard,
    isInActiveSoloMatch,
    getBestSummaryForHub,
    formatTime,
  };
})();
