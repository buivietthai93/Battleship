(() => {
  const SIZE = 4;
  const STORAGE_STATE = 'dg_2048_state_v1';
  const STORAGE_BEST = 'dg_2048_best_v1';
  const STORAGE_BEST_TILE = 'dg_2048_best_tile_v1';
  const STORAGE_SOUND = 'dg_2048_sound_v1';

  let cfg = {
    apiBase: () => window.location.origin,
    toast: () => {},
    createAvatarNode: null,
    renderAvatarElement: null,
    confirmSurrender: null,
    getSocket: () => null,
    getAccount: () => ({ token: null, username: null, isGuest: true, best2048: 0, best2048Tile: 0 }),
    onBestUpdated: () => {},
    isActiveScreen: () => false,
  };

  let initialized = false;
  let boundSocket = null;
  let nextTileId = 1;

  // Active board state (used by both Classic & active Solo match)
  let grid = createEmptyGrid();
  let score = 0;
  let moves = 0;
  let won = false;
  let keepPlaying = false;
  let gameOver = false;

  // Classic saved snapshot (so switching to Solo never loses Classic progress)
  let classicSnapshot = null;

  // Persistence & audio
  let soundEnabled = localStorage.getItem(STORAGE_SOUND) !== 'off';
  let localBest = Math.max(0, Number(localStorage.getItem(STORAGE_BEST)) || 0);
  let localBestTile = Math.max(0, Number(localStorage.getItem(STORAGE_BEST_TILE)) || 0);
  let tileDomMap = new Map();
  let cleanupGhostTimer = null;
  let syncDebounceTimer = null;
  let lastSyncedScore = 0;
  let lastSyncedTile = 0;
  let audioCtx = null;

  // Tab & Solo 1v1 state
  let activeTab = 'classic'; // 'classic' | 'solo'
  const solo = {
    view: 'lobby', // 'lobby' | 'room' | 'searching' | 'match' | 'result'
    selectedMode: 'timed_60s', // 'timed_60s' | 'race_2048'
    room: null, // { code, mode, isHost, self, opponent }
    queueMode: null,
    queueStartedAt: 0,
    queueTimerId: null,
    matchId: null,
    mode: null,
    locked: false,
    startedAt: 0,
    durationMs: null,
    matchTimerId: null,
    countdownTimerId: null,
    self: null,
    opponent: null,
    oppScore: 0,
    oppMaxTile: 0,
    oppMoves: 0,
    oppBoard: null,
    oppGameOver: false,
    lastMatchId: null,
    rematchPending: false,
    incomingRematch: false,
    canRematch: false,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  function createEmptyGrid() {
    return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  }

  function cloneGridValues(g) {
    return g.map((row) => row.map((cell) => (cell ? cell.value : 0)));
  }

  function restoreGridFromValues(mat) {
    const next = createEmptyGrid();
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const val = mat && mat[r] ? Number(mat[r][c]) : 0;
        if (val >= 2 && (val & (val - 1)) === 0) {
          next[r][c] = { id: nextTileId++, value: val };
        }
      }
    }
    return next;
  }

  function getMaxTile(g = grid) {
    let m = 0;
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (g[r][c] && g[r][c].value > m) m = g[r][c].value;
      }
    }
    return m;
  }

  function getEffectiveBest() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    return Math.max(localBest, Number(acc.best2048) || 0, score);
  }

  function getEffectiveBestTile() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    return Math.max(localBestTile, Number(acc.best2048Tile) || 0, getMaxTile());
  }

  function modeLabel(mode) {
    return mode === 'race_2048' ? 'ĐẠT 2048 NHANH NHẤT' : 'ĐUA ĐIỂM 1 PHÚT';
  }

  function formatMMSS(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function isInSoloMatch() {
    return activeTab === 'solo' && solo.view === 'match';
  }

  function isInSoloMatchOrResult() {
    return activeTab === 'solo' && (solo.view === 'match' || solo.view === 'result');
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

  function playTone(freq, duration, type = 'sine', gainVal = 0.045, delay = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {}
  }

  function playSlideSfx() {
    playTone(210, 0.055, 'triangle', 0.028);
  }

  function playMergeSfx(maxMergedVal) {
    const power = Math.max(2, Math.round(Math.log2(maxMergedVal || 4)));
    const freq = Math.min(980, 240 + power * 52);
    playTone(freq, 0.11, 'sine', 0.05);
    playTone(freq * 1.25, 0.09, 'triangle', 0.025, 0.03);
  }

  function playWinSfx() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      playTone(f, 0.22, 'triangle', 0.06, idx * 0.09);
    });
  }

  function playOverSfx() {
    playTone(220, 0.16, 'sawtooth', 0.035, 0);
    playTone(165, 0.24, 'sawtooth', 0.03, 0.13);
  }

  function playBeep(high = false) {
    playTone(high ? 880 : 440, high ? 0.16 : 0.09, 'triangle', 0.05);
  }

  // ---------------- Core 2048 Logic ----------------
  function getEmptyCells() {
    const empty = [];
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (!grid[r][c]) empty.push([r, c]);
      }
    }
    return empty;
  }

  function spawnRandomTile() {
    const empty = getEmptyCells();
    if (!empty.length) return null;
    const [r, c] = empty[Math.floor(Math.random() * empty.length)];
    const value = Math.random() < 0.9 ? 2 : 4;
    const tile = { id: nextTileId++, value };
    grid[r][c] = tile;
    return { tile, r, c };
  }

  function hasMovesAvailable() {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const cur = grid[r][c];
        if (!cur) return true;
        if (r + 1 < SIZE && grid[r + 1][c] && grid[r + 1][c].value === cur.value) return true;
        if (c + 1 < SIZE && grid[r][c + 1] && grid[r][c + 1].value === cur.value) return true;
      }
    }
    return false;
  }

  function captureClassicSnapshot() {
    classicSnapshot = {
      grid: cloneGridValues(grid),
      score,
      moves,
      won,
      keepPlaying,
      gameOver,
    };
  }

  function restoreClassicSnapshot() {
    if (!classicSnapshot) {
      if (!loadLocalState()) startNewClassicGame();
      return;
    }
    grid = restoreGridFromValues(classicSnapshot.grid);
    score = classicSnapshot.score;
    moves = classicSnapshot.moves;
    won = classicSnapshot.won;
    keepPlaying = classicSnapshot.keepPlaying;
    gameOver = classicSnapshot.gameOver;
    renderBoardFull();
    updateHud();
  }

  function saveLocalState() {
    try {
      if (!isInSoloMatchOrResult()) {
        const payload = {
          grid: cloneGridValues(grid),
          score,
          moves,
          won,
          keepPlaying,
          gameOver,
        };
        classicSnapshot = payload;
        localStorage.setItem(STORAGE_STATE, JSON.stringify(payload));
      }
      localStorage.setItem(STORAGE_BEST, String(localBest));
      localStorage.setItem(STORAGE_BEST_TILE, String(localBestTile));
    } catch {}
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_STATE);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.grid) || parsed.grid.length !== SIZE) return false;
      const restored = restoreGridFromValues(parsed.grid);
      let count = 0;
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          if (restored[r][c]) count++;
        }
      }
      if (count === 0) return false;
      grid = restored;
      score = Math.max(0, Number(parsed.score) || 0);
      moves = Math.max(0, Number(parsed.moves) || 0);
      won = Boolean(parsed.won);
      keepPlaying = Boolean(parsed.keepPlaying);
      gameOver = Boolean(parsed.gameOver) || !hasMovesAvailable();
      captureClassicSnapshot();
      return true;
    } catch {
      return false;
    }
  }

  // ---------------- Tile DOM & Smooth Transitions ----------------
  function tileClassForValue(val) {
    if (val <= 2048) return `v-${val}`;
    return 'v-super';
  }

  function tileDigitClass(val) {
    const len = String(val || '').length;
    if (len >= 6) return 'digits-6';
    if (len === 5) return 'digits-5';
    if (len === 4) return 'digits-4';
    return '';
  }

  function createTileEl(tile, r, c, animClass = '') {
    const outer = document.createElement('div');
    outer.className = 'g2048-tile';
    outer.dataset.tileId = String(tile.id);
    outer.style.setProperty('--row', String(r));
    outer.style.setProperty('--col', String(c));

    const inner = document.createElement('div');
    const digitCls = tileDigitClass(tile.value);
    inner.className = `g2048-tile-inner ${tileClassForValue(tile.value)}${digitCls ? ` ${digitCls}` : ''}${animClass ? ` ${animClass}` : ''}`;
    inner.textContent = String(tile.value);
    outer.appendChild(inner);
    return outer;
  }

  function flushMergingGhosts() {
    if (cleanupGhostTimer) {
      clearTimeout(cleanupGhostTimer);
      cleanupGhostTimer = null;
    }
    const layer = $('#g2048-tile-layer');
    if (!layer) return;
    layer.querySelectorAll('.g2048-tile.is-merging-out').forEach((el) => el.remove());
  }

  function renderBoardFull() {
    const layer = $('#g2048-tile-layer');
    if (!layer) return;
    flushMergingGhosts();
    layer.innerHTML = '';
    tileDomMap.clear();

    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const tile = grid[r][c];
        if (!tile) continue;
        const el = createTileEl(tile, r, c, 'is-new');
        layer.appendChild(el);
        tileDomMap.set(tile.id, el);
      }
    }
  }

  function animateBoardTransition({ movedTiles, merges, spawned }) {
    const layer = $('#g2048-tile-layer');
    if (!layer) return;

    flushMergingGhosts();

    for (const m of movedTiles) {
      const el = tileDomMap.get(m.tile.id);
      if (el) {
        el.style.setProperty('--row', String(m.toR));
        el.style.setProperty('--col', String(m.toC));
        const inner = el.firstElementChild;
        if (inner) inner.classList.remove('is-new', 'is-merged');
      } else {
        const created = createTileEl(m.tile, m.toR, m.toC);
        layer.appendChild(created);
        tileDomMap.set(m.tile.id, created);
      }
    }

    const ghostsToRemove = [];
    for (const mg of merges) {
      for (const src of mg.sources) {
        const srcEl = tileDomMap.get(src.id);
        tileDomMap.delete(src.id);
        if (srcEl) {
          srcEl.classList.add('is-merging-out');
          srcEl.style.setProperty('--row', String(mg.r));
          srcEl.style.setProperty('--col', String(mg.c));
          ghostsToRemove.push(srcEl);
        }
      }
      const mergedEl = createTileEl(mg.result, mg.r, mg.c, 'is-merged');
      mergedEl.classList.add('is-merged-top');
      layer.appendChild(mergedEl);
      tileDomMap.set(mg.result.id, mergedEl);
    }

    if (spawned) {
      const spawnEl = createTileEl(spawned.tile, spawned.r, spawned.c, 'is-new');
      layer.appendChild(spawnEl);
      tileDomMap.set(spawned.tile.id, spawnEl);
    }

    if (ghostsToRemove.length) {
      cleanupGhostTimer = setTimeout(() => {
        for (const el of ghostsToRemove) {
          if (el.parentNode) el.remove();
        }
        cleanupGhostTimer = null;
      }, 145);
    }
  }

  function showScoreDelta(gain) {
    if (gain <= 0) return;
    const host = $('#g2048-score-delta');
    if (!host) return;
    const el = document.createElement('span');
    el.className = 'g2048-score-delta';
    el.textContent = `+${gain}`;
    host.appendChild(el);
    setTimeout(() => el.remove(), 700);
  }

  // ---------------- Layout & HUD Sync ----------------
  function syncSectionVisibility() {
    const isSolo = activeTab === 'solo';
    const inSoloArena = isSolo && (solo.view === 'match' || solo.view === 'result');

    $('#g2048-tab-classic').classList.toggle('active', !isSolo);
    $('#g2048-tab-classic').setAttribute('aria-selected', String(!isSolo));
    $('#g2048-tab-solo').classList.toggle('active', isSolo);
    $('#g2048-tab-solo').setAttribute('aria-selected', String(isSolo));

    $('#g2048-classic-scores').hidden = isSolo;
    $('#g2048-solo-panel').hidden = !isSolo || inSoloArena;
    $('#g2048-solo-lobby').hidden = solo.view !== 'lobby';
    $('#g2048-solo-room').hidden = solo.view !== 'room';
    $('#g2048-solo-searching').hidden = solo.view !== 'searching';

    $('#g2048-solo-hud').hidden = !inSoloArena;
    $('#g2048-arena').hidden = isSolo && !inSoloArena;
    $('#g2048-classic-side').hidden = inSoloArena;
    $('#g2048-solo-side').hidden = !inSoloArena;

    const btnNew = $('#g2048-btn-new');
    if (btnNew) btnNew.hidden = inSoloArena;
    const hintRestart = $('#g2048-hint-restart');
    if (hintRestart) hintRestart.hidden = inSoloArena;

    const surrenderBtn = $('#g2048-solo-surrender');
    if (surrenderBtn) surrenderBtn.hidden = !(isSolo && solo.view === 'match');

    const screen = $('#screen-2048');
    if (screen) {
      const wasSolo = screen.classList.contains('g2048-in-solo-match');
      screen.classList.toggle('g2048-in-solo-match', inSoloArena);
      if (inSoloArena && !wasSolo) {
        try { window.scrollTo(0, 0); } catch {}
      }
    }
  }

  function updateSoloHudStats() {
    if (!isInSoloMatchOrResult()) return;
    const myTile = getMaxTile();
    $('#g2048-hud-self-score').textContent = score.toLocaleString('vi-VN');
    $('#g2048-hud-self-tile').textContent = `Ô ${myTile}`;
    $('#g2048-hud-opp-score').textContent = solo.oppScore.toLocaleString('vi-VN');
    $('#g2048-hud-opp-tile').textContent = `Ô ${solo.oppMaxTile}`;

    const statusEl = $('#g2048-opp-status');
    if (statusEl) {
      statusEl.textContent = solo.oppGameOver ? 'Hết nước đi' : 'Đang chơi';
      statusEl.classList.toggle('is-over', Boolean(solo.oppGameOver));
    }

    const diffEl = $('#g2048-solo-diff');
    if (diffEl) {
      diffEl.classList.remove('is-leading', 'is-trailing');
      if (solo.mode === 'race_2048') {
        diffEl.textContent = `Ô cao nhất: Bạn ${myTile} vs Đối thủ ${solo.oppMaxTile} (Mục tiêu 2048)`;
        if (myTile > solo.oppMaxTile) diffEl.classList.add('is-leading');
        else if (myTile < solo.oppMaxTile) diffEl.classList.add('is-trailing');
      } else {
        const diff = score - solo.oppScore;
        if (diff > 0) {
          diffEl.textContent = `Bạn đang dẫn +${diff.toLocaleString('vi-VN')} điểm`;
          diffEl.classList.add('is-leading');
        } else if (diff < 0) {
          diffEl.textContent = `Đang kém ${Math.abs(diff).toLocaleString('vi-VN')} điểm`;
          diffEl.classList.add('is-trailing');
        } else {
          diffEl.textContent = 'Hai bên đang hòa điểm!';
        }
      }
    }
  }

  function renderOpponentMiniBoard(board) {
    const host = $('#g2048-opp-mini-grid');
    if (!host) return;
    host.innerHTML = '';
    const mat = Array.isArray(board) && board.length === 4
      ? board
      : Array.from({ length: 4 }, () => [0, 0, 0, 0]);

    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const val = Number(mat[r][c]) || 0;
        const cell = document.createElement('div');
        const digitCls = tileDigitClass(val);
        cell.className = val > 0
          ? `g2048-mini-cell g2048-tile-inner ${tileClassForValue(val)}${digitCls ? ` ${digitCls}` : ''}`
          : 'g2048-mini-cell';
        cell.textContent = val > 0 ? String(val) : '';
        host.appendChild(cell);
      }
    }
  }

  function updateHud() {
    const maxTile = getMaxTile();
    if (score > localBest) localBest = score;
    if (maxTile > localBestTile) localBestTile = maxTile;

    const effBest = getEffectiveBest();
    const effBestTile = getEffectiveBestTile();

    const scoreEl = $('#g2048-score');
    const bestEl = $('#g2048-best');
    const maxTileEl = $('#g2048-max-tile');
    const movesEl = $('#g2048-moves');
    const bestTileEl = $('#g2048-best-tile');
    const goalEl = $('#g2048-goal-pill');
    const soundLabel = $('#g2048-sound-label');
    const syncNote = $('#g2048-sync-note');

    if (scoreEl) scoreEl.textContent = score.toLocaleString('vi-VN');
    if (bestEl) bestEl.textContent = effBest.toLocaleString('vi-VN');
    if (maxTileEl) maxTileEl.textContent = maxTile > 0 ? String(maxTile) : '0';
    if (movesEl) movesEl.textContent = String(moves);
    if (bestTileEl) bestTileEl.textContent = effBestTile > 0 ? String(effBestTile) : '—';

    if (goalEl) {
      const nextGoal = maxTile >= 2048 ? maxTile * 2 : 2048;
      goalEl.textContent = `Mục tiêu: ${nextGoal}`;
    }

    if (soundLabel) soundLabel.textContent = soundEnabled ? '🔊 Âm thanh' : '🔇 Tắt âm';

    if (syncNote) {
      const acc = cfg.getAccount ? cfg.getAccount() : {};
      syncNote.textContent = acc.token
        ? 'Kỷ lục đang được đồng bộ tự động vào tài khoản DrakenGame.'
        : 'Đang chơi khách: kỷ lục lưu trên trình duyệt. Đăng nhập để lên bảng xếp hạng!';
    }

    const inSolo = isInSoloMatchOrResult();
    const winOverlay = $('#g2048-overlay-win');
    const overOverlay = $('#g2048-overlay-over');
    const overTitle = $('#g2048-over-title');
    const overSummary = $('#g2048-over-summary');
    const overActions = $('#g2048-over-actions');

    if (winOverlay) {
      winOverlay.hidden = inSolo || !(won && !keepPlaying && !gameOver);
    }

    if (overOverlay) {
      const showOver = inSolo
        ? (solo.view === 'match' && gameOver)
        : gameOver;
      overOverlay.hidden = !showOver;
      if (showOver) {
        if (inSolo) {
          if (overTitle) overTitle.textContent = 'BẠN ĐÃ HẾT NƯỚC ĐI';
          if (overSummary) {
            overSummary.textContent = `Điểm hiện tại: ${score.toLocaleString('vi-VN')} · Ô lớn nhất: ${maxTile}. Đang chờ đối thủ hoàn thành...`;
          }
          if (overActions) overActions.hidden = true;
        } else {
          if (overTitle) overTitle.textContent = 'TRÒ CHƠI KẾT THÚC';
          if (overSummary) {
            overSummary.textContent = `Điểm: ${score.toLocaleString('vi-VN')} · Ô lớn nhất: ${maxTile} · ${moves} lượt đi`;
          }
          if (overActions) overActions.hidden = false;
        }
      }
    }

    updateSoloHudStats();

    if (cfg.onBestUpdated) {
      cfg.onBestUpdated({ best2048: effBest, best2048Tile: effBestTile });
    }
  }

  // ---------------- Move Execution (No Undo) ----------------
  function move(direction) {
    if (activeTab === 'solo' && solo.view !== 'match') return false;
    if (isInSoloMatch() && solo.locked) return false;
    if (gameOver) return false;
    if (!isInSoloMatch() && won && !keepPlaying) return false;

    const nextGrid = createEmptyGrid();
    const movedTiles = [];
    const merges = [];
    let moved = false;
    let gained = 0;
    let highestMerged = 0;

    for (let i = 0; i < SIZE; i++) {
      const line = [];
      for (let j = 0; j < SIZE; j++) {
        let r, c;
        if (direction === 'left') { r = i; c = j; }
        else if (direction === 'right') { r = i; c = SIZE - 1 - j; }
        else if (direction === 'up') { r = j; c = i; }
        else { r = SIZE - 1 - j; c = i; }

        if (grid[r][c]) {
          line.push({ tile: grid[r][c], r, c });
        }
      }

      let writeIdx = 0;
      let k = 0;
      while (k < line.length) {
        let destR, destC;
        if (direction === 'left') { destR = i; destC = writeIdx; }
        else if (direction === 'right') { destR = i; destC = SIZE - 1 - writeIdx; }
        else if (direction === 'up') { destR = writeIdx; destC = i; }
        else { destR = SIZE - 1 - writeIdx; destC = i; }

        if (k + 1 < line.length && line[k].tile.value === line[k + 1].tile.value) {
          const mergedVal = line[k].tile.value * 2;
          const resultTile = { id: nextTileId++, value: mergedVal };
          nextGrid[destR][destC] = resultTile;
          merges.push({
            sources: [line[k].tile, line[k + 1].tile],
            result: resultTile,
            r: destR,
            c: destC,
          });
          gained += mergedVal;
          if (mergedVal > highestMerged) highestMerged = mergedVal;
          moved = true;
          k += 2;
        } else {
          const item = line[k];
          nextGrid[destR][destC] = item.tile;
          movedTiles.push({
            tile: item.tile,
            toR: destR,
            toC: destC,
          });
          if (item.r !== destR || item.c !== destC) moved = true;
          k += 1;
        }
        writeIdx++;
      }
    }

    if (!moved) return false;

    grid = nextGrid;
    score += gained;
    moves += 1;

    const spawned = spawnRandomTile();
    const maxTileNow = getMaxTile();
    const justWonClassic = !isInSoloMatch() && !won && highestMerged >= 2048;
    if (justWonClassic) won = true;

    const noMovesLeft = !hasMovesAvailable();
    if (noMovesLeft) gameOver = true;

    animateBoardTransition({ movedTiles, merges, spawned });
    if (gained > 0 && !isInSoloMatch()) showScoreDelta(gained);

    if (justWonClassic) {
      playWinSfx();
      if (cfg.toast) cfg.toast('🎉 Chúc mừng! Bạn đã tạo ra ô 2048!', 4000);
    } else if (gameOver) {
      playOverSfx();
    } else if (merges.length > 0) {
      playMergeSfx(highestMerged);
    } else {
      playSlideSfx();
    }

    updateHud();
    saveLocalState();
    scheduleServerSync(justWonClassic || gameOver);

    // Broadcast live progress to Solo 1v1 server
    if (isInSoloMatch()) {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (s && solo.matchId) {
        s.emit('s2048_progress', {
          matchId: solo.matchId,
          score,
          maxTile: maxTileNow,
          moves,
          board: cloneGridValues(grid),
          gameOver,
        });
      }
    }
    return true;
  }

  function startNewClassicGame() {
    if (isInSoloMatch()) return;
    grid = createEmptyGrid();
    score = 0;
    moves = 0;
    won = false;
    keepPlaying = false;
    gameOver = false;
    spawnRandomTile();
    spawnRandomTile();
    renderBoardFull();
    updateHud();
    saveLocalState();
  }

  // ---------------- Solo 1v1 Timers & Views ----------------
  function stopSoloTimers() {
    clearInterval(solo.queueTimerId);
    clearInterval(solo.matchTimerId);
    clearInterval(solo.countdownTimerId);
    solo.queueTimerId = null;
    solo.matchTimerId = null;
    solo.countdownTimerId = null;
  }

  function renderRoomCodeTiles(code) {
    const container = $('#g2048-solo-room-code');
    const chars = String(code || '-----').padEnd(5, '-').slice(0, 5).split('');
    if (container) {
      container.innerHTML = chars.map((ch) => `<span class="code-tile">${ch}</span>`).join('');
    }
    const inline = $('#g2048-room-code-inline');
    if (inline) inline.textContent = code || '-----';
  }

  function renderSoloRoom() {
    const r = solo.room;
    if (!r) return;

    renderRoomCodeTiles(r.code);
    $('#g2048-room-self-name').textContent = r.self.username;
    $('#g2048-room-self-role').textContent = r.isHost ? 'CHỦ PHÒNG · BẠN' : 'BẠN';
    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#g2048-room-self-avatar'), r.self.avatar, r.self.username);
    }

    const btnTimed = $('#g2048-room-mode-timed');
    const btnRace = $('#g2048-room-mode-race');
    btnTimed.classList.toggle('active', r.mode === 'timed_60s');
    btnRace.classList.toggle('active', r.mode === 'race_2048');
    btnTimed.disabled = !r.isHost;
    btnRace.disabled = !r.isHost;

    const waitSlot = $('#g2048-room-wait-slot');
    const oppCard = $('#g2048-room-opp-card');
    const kickBtn = $('#g2048-room-kick');
    const startBtn = $('#g2048-solo-start-room');
    const leaveBtn = $('#g2048-solo-leave-room');
    const statusText = $('#g2048-room-status-text');

    if (r.opponent) {
      waitSlot.hidden = true;
      oppCard.hidden = false;
      $('#g2048-room-opp-name').textContent = r.opponent.username;
      $('#g2048-room-opp-role').textContent = r.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG';
      if (cfg.renderAvatarElement) {
        cfg.renderAvatarElement($('#g2048-room-opp-avatar'), r.opponent.avatar, r.opponent.username);
      }
      kickBtn.hidden = !r.isHost;
      $('#g2048-room-heading').textContent = 'SẴN SÀNG THI ĐẤU 2048';
      $('#g2048-room-sub').textContent = r.isHost
        ? 'Đối thủ đã vào phòng. Chọn chế độ rồi bấm "Bắt đầu trận đấu"!'
        : `Chế độ hiện tại: ${modeLabel(r.mode)}. Đang chờ chủ phòng bắt đầu...`;
      statusText.textContent = r.isHost
        ? 'Đã đủ 2 người chơi — sẵn sàng bắt đầu (2/2)'
        : 'Đang chờ chủ phòng bắt đầu trận đấu (2/2)';
    } else {
      waitSlot.hidden = false;
      oppCard.hidden = true;
      kickBtn.hidden = true;
      $('#g2048-room-heading').textContent = 'CHỜ ĐỐI THỦ VÀO PHÒNG';
      $('#g2048-room-sub').textContent = 'Gửi mã phòng bên phải cho bạn bè để cùng thi đấu 2048.';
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

  function startSoloQueueTimer() {
    clearInterval(solo.queueTimerId);
    solo.queueStartedAt = Date.now();
    $('#g2048-solo-queue-timer').textContent = '00:00';
    solo.queueTimerId = setInterval(() => {
      $('#g2048-solo-queue-timer').textContent = formatMMSS(Date.now() - solo.queueStartedAt);
    }, 500);
  }

  function beginSoloMatch(payload) {
    stopSoloTimers();
    if (!isInSoloMatchOrResult()) {
      captureClassicSnapshot();
    }

    activeTab = 'solo';
    solo.view = 'match';
    solo.room = null;
    solo.queueMode = null;
    solo.matchId = payload.matchId;
    solo.lastMatchId = payload.matchId;
    solo.mode = payload.mode;
    solo.durationMs = payload.durationMs || null;
    solo.self = payload.self;
    solo.opponent = payload.opponent;
    solo.oppScore = 0;
    solo.oppMoves = 0;
    solo.oppBoard = payload.initialBoard;
    solo.oppGameOver = false;
    solo.rematchPending = false;
    solo.incomingRematch = false;
    solo.canRematch = false;
    solo.locked = true;

    grid = restoreGridFromValues(payload.initialBoard);
    score = 0;
    moves = 0;
    won = false;
    keepPlaying = true;
    gameOver = false;
    solo.oppMaxTile = getMaxTile(grid);

    // Populate HUD header
    $('#g2048-hud-self-name').textContent = payload.self.username;
    $('#g2048-hud-opp-name').textContent = payload.opponent.username;
    if (cfg.renderAvatarElement) {
      cfg.renderAvatarElement($('#g2048-hud-self-avatar'), payload.self.avatar, payload.self.username);
      cfg.renderAvatarElement($('#g2048-hud-opp-avatar'), payload.opponent.avatar, payload.opponent.username);
    }
    $('#g2048-hud-mode').textContent = modeLabel(payload.mode);
    const timerEl = $('#g2048-solo-timer');
    timerEl.classList.remove('is-warning', 'is-danger');
    timerEl.textContent = payload.mode === 'timed_60s' ? '01:00' : '00:00';

    $('#g2048-overlay-solo-result').hidden = true;
    $('#g2048-overlay-win').hidden = true;
    $('#g2048-overlay-over').hidden = true;

    syncSectionVisibility();
    renderBoardFull();
    renderOpponentMiniBoard(payload.initialBoard);
    updateHud();

    // Run 3-2-1 countdown locally synchronized to countdownMs
    const countdownMs = Number(payload.countdownMs) || 3000;
    const unlockAt = Date.now() + countdownMs;
    const cdOverlay = $('#g2048-overlay-countdown');
    const cdNum = $('#g2048-countdown-num');
    $('#g2048-countdown-mode').textContent = modeLabel(payload.mode);
    cdOverlay.hidden = false;

    let lastStep = null;
    const tickCountdown = () => {
      const rem = unlockAt - Date.now();
      if (rem <= 0) {
        clearInterval(solo.countdownTimerId);
        solo.countdownTimerId = null;
        cdNum.textContent = 'BẮT ĐẦU!';
        playBeep(true);
        setTimeout(() => {
          cdOverlay.hidden = true;
        }, 320);
        solo.locked = false;
        solo.startedAt = Date.now();
        startSoloMatchClock();
        return;
      }
      const sec = Math.ceil(rem / 1000);
      if (sec !== lastStep) {
        lastStep = sec;
        cdNum.textContent = String(sec);
        playBeep(false);
      }
    };
    tickCountdown();
    solo.countdownTimerId = setInterval(tickCountdown, 100);
  }

  function startSoloMatchClock() {
    clearInterval(solo.matchTimerId);
    const timerEl = $('#g2048-solo-timer');
    const tick = () => {
      if (solo.view !== 'match') {
        clearInterval(solo.matchTimerId);
        solo.matchTimerId = null;
        return;
      }
      const elapsed = Date.now() - solo.startedAt;
      if (solo.mode === 'timed_60s') {
        const rem = Math.max(0, (solo.durationMs || 60000) - elapsed);
        const remSec = Math.ceil(rem / 1000);
        timerEl.textContent = formatMMSS(remSec * 1000);
        timerEl.classList.toggle('is-danger', remSec <= 10);
        timerEl.classList.toggle('is-warning', remSec > 10 && remSec <= 20);
      } else {
        timerEl.textContent = formatMMSS(elapsed);
        timerEl.classList.remove('is-warning', 'is-danger');
      }
    };
    tick();
    solo.matchTimerId = setInterval(tick, 150);
  }

  function describeSoloReason(payload) {
    const secs = Math.max(1, Math.round((payload.elapsedMs || 0) / 1000));
    switch (payload.reason) {
      case 'time_up':
        return 'Hết 1 phút thi đấu — kết quả được tính theo tổng điểm!';
      case 'reached_2048':
        if (payload.outcome === 'win') return `Bạn đã chạm ô 2048 đầu tiên sau ${secs} giây!`;
        return `${payload.opponent.username} đã chạm ô 2048 trước sau ${secs} giây!`;
      case 'both_gameover':
        return 'Cả hai người chơi đều hết nước đi.';
      case 'surrender':
        return payload.outcome === 'win'
          ? `${payload.opponent.username} đã đầu hàng.`
          : 'Bạn đã đầu hàng.';
      case 'opponent_left':
        return `${payload.opponent.username} đã rời trận đấu.`;
      default:
        return 'Trận đấu đã kết thúc.';
    }
  }

  function showSoloResult(payload) {
    stopSoloTimers();
    solo.locked = true;
    solo.view = 'result';
    solo.matchId = null;
    solo.lastMatchId = payload.matchId;
    solo.canRematch = Boolean(payload.canRematch);
    solo.rematchPending = false;
    solo.incomingRematch = false;

    $('#g2048-overlay-countdown').hidden = true;
    $('#g2048-overlay-over').hidden = true;

    const badge = $('#g2048-solo-res-badge');
    const title = $('#g2048-solo-res-title');
    if (payload.outcome === 'win') {
      badge.textContent = '★ CHIẾN THẮNG ★';
      badge.classList.remove('over');
      title.textContent = 'BẠN ĐÃ THẮNG!';
      playWinSfx();
    } else if (payload.outcome === 'lose') {
      badge.textContent = 'THẤT BẠI';
      badge.classList.add('over');
      title.textContent = 'BẠN ĐÃ THUA!';
      playOverSfx();
    } else {
      badge.textContent = 'HÒA';
      badge.classList.remove('over');
      title.textContent = 'HÒA NHAU!';
      playSlideSfx();
    }

    $('#g2048-solo-res-reason').textContent = describeSoloReason(payload);
    $('#g2048-res-self-name').textContent = payload.self.username;
    $('#g2048-res-self-score').textContent = Number(payload.self.score || 0).toLocaleString('vi-VN');
    $('#g2048-res-self-meta').textContent = `Ô lớn nhất: ${payload.self.maxTile}`;

    $('#g2048-res-opp-name').textContent = payload.opponent.username;
    $('#g2048-res-opp-score').textContent = Number(payload.opponent.score || 0).toLocaleString('vi-VN');
    $('#g2048-res-opp-meta').textContent = `Ô lớn nhất: ${payload.opponent.maxTile}`;

    const notice = $('#g2048-solo-rematch-notice');
    notice.hidden = true;
    notice.textContent = '';

    const rematchBtn = $('#g2048-solo-rematch');
    rematchBtn.hidden = !solo.canRematch;
    rematchBtn.disabled = false;
    rematchBtn.textContent = 'Tái đấu';

    $('#g2048-overlay-solo-result').hidden = false;
    syncSectionVisibility();
    scheduleServerSync(true);
  }

  function returnToSoloLobby() {
    stopSoloTimers();
    solo.view = 'lobby';
    solo.room = null;
    solo.queueMode = null;
    solo.matchId = null;
    solo.locked = false;
    $('#g2048-overlay-countdown').hidden = true;
    $('#g2048-overlay-solo-result').hidden = true;
    $('#g2048-overlay-over').hidden = true;
    syncSectionVisibility();
  }

  function switchTab(nextTab) {
    const target = nextTab === 'solo' ? 'solo' : 'classic';
    if (target === activeTab) return;

    if (activeTab === 'solo' && solo.view === 'match') {
      if (cfg.toast) cfg.toast('Bạn đang trong trận Solo 2048! Hãy hoàn thành hoặc đầu hàng trước.');
      return;
    }

    // Leave waiting room or queue cleanly when switching back to Classic
    if (activeTab === 'solo') {
      const s = cfg.getSocket ? cfg.getSocket() : null;
      if (solo.view === 'room' && s) s.emit('s2048_leave_room');
      if (solo.view === 'searching' && s) s.emit('s2048_leave_queue');
      returnToSoloLobby();
    } else {
      captureClassicSnapshot();
    }

    activeTab = target;
    if (activeTab === 'classic') {
      restoreClassicSnapshot();
    }
    syncSectionVisibility();
  }

  // ---------------- Socket Binding ----------------
  function bindSocket(socket) {
    if (!socket || boundSocket === socket) return;
    boundSocket = socket;

    socket.on('s2048_room_state', (roomData) => {
      activeTab = 'solo';
      solo.view = 'room';
      solo.room = roomData;
      solo.selectedMode = roomData.mode;
      renderSoloRoom();
      syncSectionVisibility();
    });

    socket.on('s2048_room_closed', ({ message }) => {
      solo.room = null;
      if (solo.view === 'room') {
        returnToSoloLobby();
      }
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('s2048_notice', ({ message }) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('s2048_error', ({ message }) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('s2048_queue_joined', ({ mode }) => {
      activeTab = 'solo';
      solo.view = 'searching';
      solo.queueMode = mode;
      $('#g2048-queue-mode-label').textContent = `ĐANG TÌM ĐỐI THỦ · ${modeLabel(mode)}`;
      startSoloQueueTimer();
      syncSectionVisibility();
    });

    socket.on('s2048_queue_left', () => {
      if (solo.view === 'searching') {
        returnToSoloLobby();
      }
    });

    socket.on('s2048_match_start', (payload) => {
      beginSoloMatch(payload);
    });

    socket.on('s2048_opponent_update', (upd) => {
      if (!solo.matchId || upd.matchId !== solo.matchId) return;
      solo.oppScore = Number(upd.score) || 0;
      solo.oppMaxTile = Number(upd.maxTile) || 0;
      solo.oppMoves = Number(upd.moves) || 0;
      if (upd.board) {
        solo.oppBoard = upd.board;
        renderOpponentMiniBoard(upd.board);
      }
      if (upd.gameOver && !solo.oppGameOver) {
        solo.oppGameOver = true;
        if (cfg.toast) cfg.toast(`${solo.opponent ? solo.opponent.username : 'Đối thủ'} đã hết nước đi!`);
      }
      updateSoloHudStats();
    });

    socket.on('s2048_match_over', (payload) => {
      showSoloResult(payload);
    });

    socket.on('s2048_rematch_waiting', ({ opponent }) => {
      solo.rematchPending = true;
      const btn = $('#g2048-solo-rematch');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang chờ đối thủ...';
      }
      if (cfg.toast) cfg.toast(`Đã gửi lời mời tái đấu tới ${opponent || 'đối thủ'}!`);
    });

    socket.on('s2048_rematch_invite', ({ matchId, fromUsername }) => {
      if (solo.lastMatchId !== matchId) return;
      solo.incomingRematch = true;
      const notice = $('#g2048-solo-rematch-notice');
      if (notice) {
        notice.textContent = `${fromUsername} muốn tái đấu! Bấm "Chấp nhận tái đấu" để bắt đầu ngay.`;
        notice.hidden = false;
      }
      const btn = $('#g2048-solo-rematch');
      if (btn) {
        btn.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Chấp nhận tái đấu';
      }
    });

    socket.on('s2048_rematch_declined', ({ byUsername }) => {
      solo.rematchPending = false;
      const btn = $('#g2048-solo-rematch');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Tái đấu';
      }
      if (cfg.toast) cfg.toast(`${byUsername || 'Đối thủ'} đã từ chối tái đấu.`);
    });

    socket.on('s2048_rematch_unavailable', ({ message }) => {
      solo.canRematch = false;
      solo.rematchPending = false;
      solo.incomingRematch = false;
      const btn = $('#g2048-solo-rematch');
      if (btn) btn.hidden = true;
      const notice = $('#g2048-solo-rematch-notice');
      if (notice) notice.hidden = true;
      if (message && cfg.toast) cfg.toast(message);
    });
  }

  // ---------------- Server Sync & Leaderboard ----------------
  function scheduleServerSync(immediate = false) {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    if (!acc.token) return;
    const bestToSend = Math.max(score, localBest);
    const tileToSend = Math.max(getMaxTile(), localBestTile);
    if (bestToSend <= 0) return;
    if (!immediate && bestToSend <= lastSyncedScore && tileToSend <= lastSyncedTile) return;

    clearTimeout(syncDebounceTimer);
    if (immediate) {
      pushBestToServer(bestToSend, tileToSend);
    } else {
      syncDebounceTimer = setTimeout(() => {
        pushBestToServer(Math.max(score, localBest), Math.max(getMaxTile(), localBestTile));
      }, 1500);
    }
  }

  async function pushBestToServer(scoreVal, maxTileVal) {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    if (!acc.token || scoreVal <= 0) return;
    try {
      const res = await fetch(`${cfg.apiBase()}/api/games/2048/score`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${acc.token}`,
        },
        body: JSON.stringify({ score: scoreVal, maxTile: maxTileVal }),
      });
      if (!res.ok) return;
      const data = await res.json();
      lastSyncedScore = Math.max(lastSyncedScore, data.best2048 || scoreVal);
      lastSyncedTile = Math.max(lastSyncedTile, data.best2048Tile || maxTileVal);
      if (data.best2048 > localBest) localBest = data.best2048;
      if (data.best2048Tile > localBestTile) localBestTile = data.best2048Tile;
      saveLocalState();
      if (cfg.onBestUpdated) {
        cfg.onBestUpdated({ best2048: data.best2048, best2048Tile: data.best2048Tile });
      }
      if (data.isNewBest) {
        refreshLeaderboards();
      }
    } catch {}
  }

  function renderLeaderboardInto(container, rows, maxItems) {
    if (!container) return;
    container.innerHTML = '';
    const slice = Array.isArray(rows) ? rows.slice(0, maxItems) : [];
    if (!slice.length) {
      const p = document.createElement('p');
      p.className = 'g2048-lb-empty';
      p.textContent = 'Chưa có người chơi nào ghi điểm. Hãy là người đầu tiên lập kỷ lục!';
      container.appendChild(p);
      return;
    }

    const acc = cfg.getAccount ? cfg.getAccount() : {};
    const myName = acc.username;

    slice.forEach((entry, index) => {
      const row = document.createElement('div');
      row.className = `g2048-lb-row${myName && entry.username === myName ? ' is-me' : ''}`;

      const left = document.createElement('div');
      left.className = 'g2048-lb-left';

      const rank = document.createElement('span');
      rank.className = `g2048-lb-rank${index < 3 ? ` rank-${index + 1}` : ''}`;
      rank.textContent = `#${index + 1}`;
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

      if (entry.bestTile > 0) {
        const tileBadge = document.createElement('span');
        tileBadge.className = 'g2048-lb-tile';
        tileBadge.textContent = String(entry.bestTile);
        tileBadge.title = `Ô lớn nhất: ${entry.bestTile}`;
        right.appendChild(tileBadge);
      }

      const sc = document.createElement('span');
      sc.className = 'g2048-lb-score';
      sc.textContent = Number(entry.bestScore || 0).toLocaleString('vi-VN');
      right.appendChild(sc);

      row.append(left, right);
      container.appendChild(row);
    });
  }

  async function refreshLeaderboards() {
    try {
      const res = await fetch(`${cfg.apiBase()}/api/games/2048/leaderboard?limit=10`);
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data.leaderboard) ? data.leaderboard : [];
      renderLeaderboardInto($('#g2048-leaderboard'), rows, 10);
      renderLeaderboardInto($('#hub-2048-leaderboard'), rows, 5);
    } catch {}
  }

  function syncAccount() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    if (acc.best2048 > localBest) localBest = acc.best2048;
    if (acc.best2048Tile > localBestTile) localBestTile = acc.best2048Tile;
    lastSyncedScore = Number(acc.best2048) || 0;
    lastSyncedTile = Number(acc.best2048Tile) || 0;
    updateHud();
    if (acc.token && (localBest > lastSyncedScore || localBestTile > lastSyncedTile)) {
      pushBestToServer(localBest, localBestTile);
    }
    refreshLeaderboards();
  }

  // ---------------- Input Handlers (Keyboard + Swipe) ----------------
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
    if (activeTab === 'solo' && solo.view !== 'match') return;

    const key = e.key;
    let dir = null;
    if (key === 'ArrowUp' || key === 'w' || key === 'W') dir = 'up';
    else if (key === 'ArrowDown' || key === 's' || key === 'S') dir = 'down';
    else if (key === 'ArrowLeft' || key === 'a' || key === 'A') dir = 'left';
    else if (key === 'ArrowRight' || key === 'd' || key === 'D') dir = 'right';

    if (dir) {
      e.preventDefault();
      move(dir);
      return;
    }

    if (activeTab === 'classic' && (key === 'r' || key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      startNewClassicGame();
    }
  }

  function bindBoardSwipe(board) {
    if (!board) return;
    const MIN_SWIPE_END = 24;
    const MIN_SWIPE_LIVE = 30;
    let startX = null;
    let startY = null;
    let activePointerId = null;
    let movedThisGesture = false;

    const resetGesture = (pointerId) => {
      if (pointerId !== undefined && board.hasPointerCapture && board.hasPointerCapture(pointerId)) {
        try { board.releasePointerCapture(pointerId); } catch {}
      }
      startX = null;
      startY = null;
      activePointerId = null;
      movedThisGesture = false;
    };

    const resolveDir = (dx, dy) => {
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absX >= absY) return dx > 0 ? 'right' : 'left';
      return dy > 0 ? 'down' : 'up';
    };

    // Guard iOS Safari against scroll/pull-to-refresh inside the 2048 board only
    board.addEventListener('touchmove', (e) => {
      if (e.touches.length === 1) e.preventDefault();
    }, { passive: false });

    board.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('button')) return;
      if (activePointerId !== null) return;
      startX = e.clientX;
      startY = e.clientY;
      activePointerId = e.pointerId;
      movedThisGesture = false;
      try { board.setPointerCapture(e.pointerId); } catch {}
    });

    board.addEventListener('pointermove', (e) => {
      if (activePointerId !== e.pointerId || movedThisGesture || startX === null || startY === null) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < MIN_SWIPE_LIVE) return;
      movedThisGesture = true;
      move(resolveDir(dx, dy));
    });

    board.addEventListener('pointerup', (e) => {
      if (activePointerId !== e.pointerId || startX === null || startY === null) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const alreadyMoved = movedThisGesture;
      resetGesture(e.pointerId);

      if (alreadyMoved) return;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < MIN_SWIPE_END) return;
      move(resolveDir(dx, dy));
    });

    board.addEventListener('pointercancel', (e) => {
      if (activePointerId === e.pointerId) resetGesture(e.pointerId);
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

  function copySoloRoomCode() {
    const code = solo.room && solo.room.code;
    if (!code) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(
        () => cfg.toast && cfg.toast(`Đã sao chép mã phòng Solo 2048: ${code}`),
        () => cfg.toast && cfg.toast(`Mã phòng Solo 2048: ${code}`)
      );
    } else if (cfg.toast) {
      cfg.toast(`Mã phòng Solo 2048: ${code}`);
    }
  }

  function bindControls() {
    // Classic controls
    const btnNew = $('#g2048-btn-new');
    const btnWinNew = $('#g2048-btn-win-new');
    const btnRetry = $('#g2048-btn-retry');
    const btnContinue = $('#g2048-btn-continue');
    const btnSound = $('#g2048-btn-sound');
    const btnRefreshLb = $('#g2048-btn-refresh-lb');

    if (btnNew) btnNew.addEventListener('click', startNewClassicGame);
    if (btnWinNew) btnWinNew.addEventListener('click', startNewClassicGame);
    if (btnRetry) btnRetry.addEventListener('click', startNewClassicGame);
    if (btnContinue) {
      btnContinue.addEventListener('click', () => {
        keepPlaying = true;
        updateHud();
        saveLocalState();
      });
    }
    if (btnSound) {
      btnSound.addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        localStorage.setItem(STORAGE_SOUND, soundEnabled ? 'on' : 'off');
        updateHud();
        if (soundEnabled) playSlideSfx();
      });
    }
    if (btnRefreshLb) btnRefreshLb.addEventListener('click', refreshLeaderboards);

    // Mode tabs (Classic vs Solo 1v1)
    $$('.g2048-mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.modeTab));
    });

    // Solo mode picker cards (timed_60s vs race_2048)
    $$('#g2048-rule-picker .g2048-rule-card').forEach((card) => {
      card.addEventListener('click', () => {
        solo.selectedMode = card.dataset.soloMode === 'race_2048' ? 'race_2048' : 'timed_60s';
        $$('#g2048-rule-picker .g2048-rule-card').forEach((c) => {
          c.classList.toggle('active', c.dataset.soloMode === solo.selectedMode);
        });
      });
    });

    // Solo Create / Queue / Join
    const btnCreate = $('#g2048-solo-create');
    if (btnCreate) {
      btnCreate.addEventListener('click', () => {
        const s = requireSocket();
        if (!s) return;
        s.emit('s2048_create_room', { mode: solo.selectedMode });
      });
    }

    const btnQueue = $('#g2048-solo-queue');
    if (btnQueue) {
      btnQueue.addEventListener('click', () => {
        const s = requireSocket();
        if (!s) return;
        s.emit('s2048_join_queue', { mode: solo.selectedMode });
      });
    }

    const btnCancelQueue = $('#g2048-solo-cancel-queue');
    if (btnCancelQueue) {
      btnCancelQueue.addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('s2048_leave_queue');
        returnToSoloLobby();
      });
    }

    const joinForm = $('#g2048-solo-join-form');
    if (joinForm) {
      joinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const codeEl = $('#g2048-solo-code-input');
        const code = codeEl ? codeEl.value.trim().toUpperCase() : '';
        if (!code) {
          if (cfg.toast) cfg.toast('Vui lòng nhập mã phòng gồm 5 ký tự.');
          return;
        }
        const s = requireSocket();
        if (!s) return;
        s.emit('s2048_join_room', { code });
      });
    }

    // Solo Waiting Room controls
    const roomCodeEl = $('#g2048-solo-room-code');
    const btnCopyCode = $('#g2048-solo-copy-code');
    if (roomCodeEl) roomCodeEl.addEventListener('click', copySoloRoomCode);
    if (btnCopyCode) btnCopyCode.addEventListener('click', copySoloRoomCode);

    $$('#g2048-room-mode-switch .g2048-room-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!solo.room || !solo.room.isHost) return;
        const s = requireSocket();
        if (!s) return;
        s.emit('s2048_set_mode', { mode: btn.dataset.roomMode });
      });
    });

    const btnKick = $('#g2048-room-kick');
    if (btnKick) {
      btnKick.addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('s2048_kick_guest');
      });
    }

    const btnLeaveRoom = $('#g2048-solo-leave-room');
    if (btnLeaveRoom) {
      btnLeaveRoom.addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('s2048_leave_room');
        returnToSoloLobby();
      });
    }

    const btnStartRoom = $('#g2048-solo-start-room');
    if (btnStartRoom) {
      btnStartRoom.addEventListener('click', () => {
        const s = requireSocket();
        if (!s) return;
        s.emit('s2048_start_room');
      });
    }

    // Active Solo match & result controls
    const btnSurrender = $('#g2048-solo-surrender');
    if (btnSurrender) {
      btnSurrender.addEventListener('click', () => {
        if (!solo.matchId) return;
        const doSurrender = () => {
          if (!solo.matchId) return;
          const s = cfg.getSocket ? cfg.getSocket() : null;
          if (s) s.emit('s2048_surrender', { matchId: solo.matchId });
        };
        if (cfg.confirmSurrender) {
          cfg.confirmSurrender({
            title: 'Xác nhận đầu hàng 2048 Solo',
            desc: 'Bạn sẽ nhận kết quả thua và trận đấu 2048 Solo kết thúc ngay lập tức.',
            confirmLabel: 'Đầu hàng',
            onConfirm: doSurrender,
          });
        } else {
          doSurrender();
        }
      });
    }

    const btnRematch = $('#g2048-solo-rematch');
    if (btnRematch) {
      btnRematch.addEventListener('click', () => {
        if (!solo.lastMatchId || solo.rematchPending) return;
        const s = requireSocket();
        if (!s) return;
        if (solo.incomingRematch) {
          s.emit('s2048_respond_rematch', { matchId: solo.lastMatchId, accept: true });
        } else {
          s.emit('s2048_request_rematch', { matchId: solo.lastMatchId });
        }
      });
    }

    const btnSoloBack = $('#g2048-solo-back');
    if (btnSoloBack) {
      btnSoloBack.addEventListener('click', () => {
        returnToSoloLobby();
      });
    }

    bindBoardSwipe($('#g2048-board'));
    document.addEventListener('keydown', onKeyDown);
  }

  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;

    bindControls();
    if (!loadLocalState()) {
      startNewClassicGame();
    } else {
      renderBoardFull();
      updateHud();
    }
    syncSectionVisibility();
    refreshLeaderboards();
  }

  function onEnter() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (s) bindSocket(s);
    syncSectionVisibility();
    updateHud();
    refreshLeaderboards();
  }

  function onLeave() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (activeTab === 'solo' && solo.view === 'room' && s) {
      s.emit('s2048_leave_room');
      returnToSoloLobby();
    } else if (activeTab === 'solo' && solo.view === 'searching' && s) {
      s.emit('s2048_leave_queue');
      returnToSoloLobby();
    }
    scheduleServerSync(true);
  }

  function isInActiveSoloMatch() {
    return activeTab === 'solo' && solo.view === 'match';
  }

  window.Draken2048 = {
    init,
    onEnter,
    onLeave,
    bindSocket,
    syncAccount,
    refreshLeaderboards,
    isInActiveSoloMatch,
    getLocalBest: () => localBest,
    getLocalBestTile: () => localBestTile,
  };
})();
