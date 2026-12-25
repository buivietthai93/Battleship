(() => {
  const STORAGE_STATE = 'dg_sudoku_state_v1';
  const STORAGE_SOUND = 'dg_sudoku_sound_v1';
  const STORAGE_GUEST_BEST = 'dg_sudoku_guest_best_v1';
  const STORAGE_SEEN_IDS = 'dg_sudoku_seen_ids_v1';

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
    getAccount: () => ({ token: null, username: null, isGuest: true, sudokuSummary: null }),
    onSummaryUpdated: () => {},
    isActiveScreen: () => false,
  };

  let initialized = false;
  let audioCtx = null;
  let soundEnabled = localStorage.getItem(STORAGE_SOUND) !== 'off';
  let timerInterval = null;
  let submitting = false;
  let requestingHint = false;
  let startingGame = false;

  // Game session state
  let session = {
    sessionId: null,
    puzzleId: null,
    level: 1,
    givens: new Array(81).fill(0),
    grid: new Array(81).fill(0),
    notes: new Array(81).fill(0), // 9-bit mask per cell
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

  // Active 3-tier hint state
  let activeHint = null; // { gridKey, tier: 1|2, data }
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
  function playConflictSfx() { playTone(185, 0.14, 'sawtooth', 0.04); }
  function playHintSfx() {
    playTone(540, 0.09, 'sine', 0.04, 0);
    playTone(720, 0.12, 'triangle', 0.04, 0.07);
  }
  function playWinSfx() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      playTone(f, 0.22, 'triangle', 0.055, idx * 0.09);
    });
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

  function getConflictSet() {
    const conflicts = new Set();
    for (let i = 0; i < 81; i++) {
      const v = session.grid[i];
      if (!v) continue;
      const peers = PEERS[i];
      for (let k = 0; k < peers.length; k++) {
        const j = peers[k];
        if (session.grid[j] === v) {
          conflicts.add(i);
          conflicts.add(j);
        }
      }
    }
    return conflicts;
  }

  function computeBaseCandidatesForCell(cell) {
    if (session.grid[cell] !== 0) return 0;
    let used = 0;
    const peers = PEERS[cell];
    for (let k = 0; k < peers.length; k++) {
      const v = session.grid[peers[k]];
      if (v >= 1 && v <= 9) used |= 1 << (v - 1);
    }
    return 0x1ff & ~used;
  }

  function getElapsedMsNow() {
    if (session.completed) return session.elapsedMs;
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

  // ---------------- Timer Loop ----------------
  function startTimerLoop() {
    stopTimerLoop();
    const tick = () => {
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

  // ---------------- Undo / Redo Snapshot Stack ----------------
  function pushUndoSnapshot() {
    session.undoStack.push({
      grid: session.grid.slice(),
      notes: session.notes.slice(),
      selectedCell: session.selectedCell,
    });
    if (session.undoStack.length > 150) session.undoStack.shift();
    session.redoStack = [];
  }

  function doUndo() {
    if (session.paused || session.completed || !session.undoStack.length) return;
    session.redoStack.push({
      grid: session.grid.slice(),
      notes: session.notes.slice(),
      selectedCell: session.selectedCell,
    });
    const prev = session.undoStack.pop();
    session.grid = prev.grid.slice();
    session.notes = prev.notes.slice();
    if (typeof prev.selectedCell === 'number') session.selectedCell = prev.selectedCell;
    clearActiveHint();
    setStatusBanner('');
    playEraseSfx();
    renderAll();
    saveLocalSession();
  }

  function doRedo() {
    if (session.paused || session.completed || !session.redoStack.length) return;
    session.undoStack.push({
      grid: session.grid.slice(),
      notes: session.notes.slice(),
      selectedCell: session.selectedCell,
    });
    const next = session.redoStack.pop();
    session.grid = next.grid.slice();
    session.notes = next.notes.slice();
    if (typeof next.selectedCell === 'number') session.selectedCell = next.selectedCell;
    clearActiveHint();
    setStatusBanner('');
    playPlaceSfx();
    renderAll();
    saveLocalSession();
  }

  // ---------------- Board Mutations ----------------
  function inputDigit(digit) {
    if (!session.sessionId || session.paused || session.completed) return;
    const idx = session.selectedCell;
    if (idx < 0 || idx >= 81) return;
    if (session.givens[idx] !== 0) return; // Given cells are immutable

    const bit = 1 << (digit - 1);

    if (session.notesMode) {
      if (session.grid[idx] !== 0) return; // Notes only on empty cells
      pushUndoSnapshot();
      session.notes[idx] ^= bit;
      playNoteSfx();
      renderAll();
      saveLocalSession();
      return;
    }

    if (session.grid[idx] === digit) {
      // Pressing same digit toggles it off for quick correction
      pushUndoSnapshot();
      session.grid[idx] = 0;
      clearActiveHint();
      setStatusBanner('');
      playEraseSfx();
      renderAll();
      saveLocalSession();
      return;
    }

    pushUndoSnapshot();
    session.grid[idx] = digit;
    session.notes[idx] = 0;

    // Auto-clear this digit from notes of all peers
    const peers = PEERS[idx];
    for (let k = 0; k < peers.length; k++) {
      session.notes[peers[k]] &= ~bit;
    }

    clearActiveHint();
    setStatusBanner('');

    const conflicts = getConflictSet();
    if (conflicts.has(idx)) {
      playConflictSfx();
    } else {
      playPlaceSfx();
    }

    renderAll();
    saveLocalSession();

    // Check if grid is now full
    if (session.grid.every((v) => v >= 1 && v <= 9)) {
      if (conflicts.size > 0) {
        setStatusBanner('Lưới đã đầy nhưng đang có ô trùng số theo luật (đánh dấu ! màu đỏ). Hãy kiểm tra và sửa lại.', true);
      } else {
        submitSolution();
      }
    }
  }

  function eraseSelectedCell() {
    if (!session.sessionId || session.paused || session.completed) return;
    const idx = session.selectedCell;
    if (idx < 0 || idx >= 81) return;
    if (session.givens[idx] !== 0) return;
    if (session.grid[idx] === 0 && session.notes[idx] === 0) return;

    pushUndoSnapshot();
    session.grid[idx] = 0;
    session.notes[idx] = 0;
    clearActiveHint();
    setStatusBanner('');
    playEraseSfx();
    renderAll();
    saveLocalSession();
  }

  function toggleNotesMode() {
    if (session.paused || session.completed) return;
    session.notesMode = !session.notesMode;
    renderToolbar();
  }

  function setPaused(nextPaused) {
    if (!session.sessionId || session.completed) return;
    session.paused = Boolean(nextPaused);
    renderOverlays();
    renderToolbar();
    saveLocalSession();
  }

  // ---------------- Server API Calls ----------------
  async function startNewGame(level = session.level) {
    if (startingGame) return;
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
    if (saved && saved.sessionId && !saved.completed) {
      setLoadingOverlay(true);
      try {
        const res = await fetch(
          `${cfg.apiBase()}/api/games/sudoku/session/${encodeURIComponent(saved.sessionId)}`,
          { headers: getAuthHeaders() }
        );
        if (res.ok) {
          const srv = await res.json();
          if (!srv.completed) {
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
            // Ensure givens stay intact even if localStorage was edited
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
        // Fallback to starting a fresh game if session is unreachable/expired
      } finally {
        setLoadingOverlay(false);
      }
    }
    await startNewGame(session.level || 1);
  }

  async function submitSolution() {
    if (submitting || !session.sessionId || session.completed) return;
    const conflicts = getConflictSet();
    if (conflicts.size > 0) {
      setStatusBanner('Lưới đang có số trùng nhau theo luật. Hãy sửa các ô báo lỗi trước khi nộp.', true);
      playConflictSfx();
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
            'Lưới đã điền đầy nhưng vẫn còn ô chưa chính xác. Ván chơi chưa kết thúc — bạn có thể kiểm tra lại hoặc dùng Gợi ý để tìm ô sai!',
            true
          );
          playConflictSfx();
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

      // Update guest local records if playing as guest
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

  // ---------------- 3-Tier Hint Logic ----------------
  function clearActiveHint() {
    activeHint = null;
    renderHintPanel();
  }

  async function requestHintTier1() {
    if (requestingHint || !session.sessionId || session.paused || session.completed) return;

    // If we already fetched a hint for this exact board state, just re-open it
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
    if (!activeHint || session.paused || session.completed) return;
    const data = activeHint.data;

    if (data.hasWrongCells && data.tier3 && Array.isArray(data.tier3.clearCells)) {
      pushUndoSnapshot();
      for (const cell of data.tier3.clearCells) {
        if (session.givens[cell] === 0) {
          session.grid[cell] = 0;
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

    pushUndoSnapshot();

    if (step.action === 'place' && Array.isArray(step.placements)) {
      for (const p of step.placements) {
        if (session.givens[p.cell] === 0) {
          session.grid[p.cell] = p.digit;
          session.notes[p.cell] = 0;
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
        // If cell had no notes yet, populate its legal candidates so elimination is visible
        if (session.notes[e.cell] === 0) {
          session.notes[e.cell] = computeBaseCandidatesForCell(e.cell);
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

    if (session.grid.every((v) => v >= 1 && v <= 9)) {
      const conflicts = getConflictSet();
      if (conflicts.size === 0) {
        submitSolution();
      }
    }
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

  // ---------------- Rendering ----------------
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
        if (session.paused || session.completed) return;
        session.selectedCell = i;
        renderBoard();
      });
      board.appendChild(btn);
    }
  }

  function renderBoard() {
    const board = $('#sdk-board');
    if (!board || board.children.length !== 81) return;

    const conflicts = getConflictSet();
    const sel = session.selectedCell;
    const selVal = sel >= 0 && sel < 81 ? session.grid[sel] : 0;
    const selRow = sel >= 0 ? ROW_OF[sel] : -1;
    const selCol = sel >= 0 ? COL_OF[sel] : -1;
    const selBox = sel >= 0 ? BOX_OF[sel] : -1;

    // Hint visual highlight sets (only shown at Tier 2+)
    const hintFocus = new Set();
    const hintRelated = new Set();
    const hintElimMap = new Map();
    const hintWrong = new Set();
    const hintColor0 = new Set();
    const hintColor1 = new Set();

    if (activeHint && activeHint.tier >= 2) {
      const d = activeHint.data;
      if (d.hasWrongCells && Array.isArray(d.wrongCells)) {
        for (const c of d.wrongCells) hintWrong.add(c);
      } else if (d.step) {
        const st = d.step;
        (st.relatedCells || []).forEach((c) => hintRelated.add(c));
        (st.focusCells || []).forEach((c) => hintFocus.add(c));
        (st.eliminations || []).forEach((e) => hintElimMap.set(e.cell, new Set(e.digits)));
        if (st.colorGroups) {
          (st.colorGroups.color0 || []).forEach((c) => hintColor0.add(c));
          (st.colorGroups.color1 || []).forEach((c) => hintColor1.add(c));
        }
      }
    }

    for (let i = 0; i < 81; i++) {
      const cellEl = board.children[i];
      const val = session.grid[i];
      const isGiven = session.givens[i] !== 0;
      const isSelected = i === sel;
      const isPeer =
        !isSelected &&
        sel >= 0 &&
        (ROW_OF[i] === selRow || COL_OF[i] === selCol || BOX_OF[i] === selBox);
      const isSameNum = selVal > 0 && val === selVal && !isSelected;
      const isConflict = conflicts.has(i);

      cellEl.className = 'sdk-cell';
      if (isGiven) cellEl.classList.add('is-given');
      else if (val > 0) cellEl.classList.add('is-user');

      if (isPeer) cellEl.classList.add('is-peer');
      if (isSameNum) cellEl.classList.add('is-same-num');
      if (isSelected) cellEl.classList.add('is-selected');
      if (isConflict) cellEl.classList.add('is-conflict');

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
          `Hàng ${ROW_OF[i] + 1} cột ${COL_OF[i] + 1}, số ${val}${isGiven ? ' (cho sẵn)' : ''}${isConflict ? ', bị trùng' : ''}`
        );
      } else {
        const noteMask = session.notes[i];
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
    const counts = new Uint8Array(10);
    for (let i = 0; i < 81; i++) {
      const v = session.grid[i];
      if (v >= 1 && v <= 9) counts[v]++;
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
    $$('#sdk-level-tabs .sdk-level-tab').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.level) === session.level);
    });

    const timerPill = $('#sdk-timer-pill');
    if (timerPill) timerPill.classList.toggle('is-paused', session.paused);
    const timerEl = $('#sdk-timer');
    if (timerEl) timerEl.textContent = formatTime(getElapsedMsNow());

    const hintBadge = $('#sdk-hint-badge');
    if (hintBadge) hintBadge.hidden = !session.usedHint;

    const btnPause = $('#sdk-btn-pause');
    if (btnPause) {
      btnPause.textContent = session.paused ? '▶ Tiếp tục' : '⏸ Tạm dừng';
      btnPause.disabled = !session.sessionId || session.completed;
    }

    const soundLabel = $('#sdk-sound-label');
    if (soundLabel) soundLabel.textContent = soundEnabled ? '🔊 Âm' : '🔇 Tắt';

    const btnUndo = $('#sdk-btn-undo');
    const btnRedo = $('#sdk-btn-redo');
    const btnNotes = $('#sdk-btn-notes');
    const btnHint = $('#sdk-btn-hint');
    const btnSubmit = $('#sdk-btn-submit');

    if (btnUndo) btnUndo.disabled = session.paused || session.completed || session.undoStack.length === 0;
    if (btnRedo) btnRedo.disabled = session.paused || session.completed || session.redoStack.length === 0;
    if (btnNotes) {
      btnNotes.classList.toggle('is-active', session.notesMode);
      btnNotes.setAttribute('aria-pressed', String(session.notesMode));
    }
    if (btnHint) btnHint.disabled = !session.sessionId || session.paused || session.completed || requestingHint;

    if (btnSubmit) {
      const isFull = session.grid.every((v) => v >= 1 && v <= 9);
      btnSubmit.hidden = !isFull || session.completed || session.paused;
    }

    const codeEl = $('#sdk-puzzle-code');
    if (codeEl) codeEl.textContent = session.puzzleId ? `Đề: ${session.puzzleId}` : '—';
  }

  function renderHintPanel() {
    const panel = $('#sdk-hint-panel');
    if (!panel) return;
    if (!activeHint) {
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
    const pauseOv = $('#sdk-overlay-pause');
    if (pauseOv) pauseOv.hidden = !session.paused || session.completed;

    const winOv = $('#sdk-overlay-win');
    if (winOv) winOv.hidden = !session.completed;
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
    if (session.paused || session.completed) return;

    const key = e.key;

    // Undo / Redo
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

    // Arrow key navigation
    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      e.preventDefault();
      let r = ROW_OF[session.selectedCell];
      let c = COL_OF[session.selectedCell];
      if (key === 'ArrowUp') r = (r + 8) % 9;
      else if (key === 'ArrowDown') r = (r + 1) % 9;
      else if (key === 'ArrowLeft') c = (c + 8) % 9;
      else if (key === 'ArrowRight') c = (c + 1) % 9;
      session.selectedCell = r * 9 + c;
      renderBoard();
    }
  }

  // ---------------- Bind UI Events ----------------
  function bindControls() {
    $$('#sdk-level-tabs .sdk-level-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvl = Number(btn.dataset.level);
        if (lvl === session.level && session.sessionId && !session.completed) return;
        startNewGame(lvl);
      });
    });

    $$('#sdk-numpad .sdk-num-btn').forEach((btn) => {
      btn.addEventListener('click', () => inputDigit(Number(btn.dataset.digit)));
    });

    const btnUndo = $('#sdk-btn-undo');
    const btnRedo = $('#sdk-btn-redo');
    const btnErase = $('#sdk-btn-erase');
    const btnNotes = $('#sdk-btn-notes');
    const btnHint = $('#sdk-btn-hint');
    const btnNew = $('#sdk-btn-new');
    const btnWinNew = $('#sdk-btn-win-new');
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

    const btnTier2 = $('#sdk-hint-btn-tier2');
    const btnTier3 = $('#sdk-hint-btn-tier3');
    const btnHintClose = $('#sdk-hint-btn-close');
    if (btnTier2) btnTier2.addEventListener('click', advanceHintToTier2);
    if (btnTier3) btnTier3.addEventListener('click', applyHintTier3);
    if (btnHintClose) {
      btnHintClose.addEventListener('click', () => {
        // Keep activeHint cached on server? Just close panel visually
        clearActiveHint();
        renderBoard();
      });
    }

    $$('#sdk-lb-tabs .sdk-lb-tab').forEach((btn) => {
      btn.addEventListener('click', () => refreshLeaderboard(Number(btn.dataset.lbLevel)));
    });

    document.addEventListener('keydown', onKeyDown);
  }

  // ---------------- Lifecycle ----------------
  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;
    buildBoardDom();
    bindControls();
    renderStatsSidebar();
  }

  function onEnter() {
    if (!session.sessionId) {
      restoreOrStartGame();
    } else {
      if (!session.completed) startTimerLoop();
      renderAll();
    }
    refreshLeaderboard(activeLbLevel);
  }

  function onLeave() {
    stopTimerLoop();
    saveLocalSession();
  }

  function syncAccount() {
    renderStatsSidebar();
    refreshLeaderboard(activeLbLevel);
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
    syncAccount,
    refreshLeaderboard,
    getBestSummaryForHub,
    formatTime,
  };
})();
