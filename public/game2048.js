(() => {
  const SIZE = 4;
  const MAX_UNDO = 15;
  const STORAGE_STATE = 'dg_2048_state_v1';
  const STORAGE_BEST = 'dg_2048_best_v1';
  const STORAGE_BEST_TILE = 'dg_2048_best_tile_v1';
  const STORAGE_SOUND = 'dg_2048_sound_v1';

  let cfg = {
    apiBase: () => window.location.origin,
    toast: () => {},
    createAvatarNode: null,
    getAccount: () => ({ token: null, username: null, isGuest: true, best2048: 0, best2048Tile: 0 }),
    onBestUpdated: () => {},
    isActiveScreen: () => false,
  };

  let initialized = false;
  let nextTileId = 1;
  let grid = createEmptyGrid(); // 4x4 of null | { id, value }
  let score = 0;
  let moves = 0;
  let won = false;
  let keepPlaying = false;
  let gameOver = false;
  let undoStack = [];
  let soundEnabled = localStorage.getItem(STORAGE_SOUND) !== 'off';
  let localBest = Math.max(0, Number(localStorage.getItem(STORAGE_BEST)) || 0);
  let localBestTile = Math.max(0, Number(localStorage.getItem(STORAGE_BEST_TILE)) || 0);
  let tileDomMap = new Map(); // tileId -> outer div
  let cleanupGhostTimer = null;
  let syncDebounceTimer = null;
  let lastSyncedScore = 0;
  let lastSyncedTile = 0;
  let audioCtx = null;

  const $ = (sel) => document.querySelector(sel);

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

  function saveLocalState() {
    try {
      const payload = {
        grid: cloneGridValues(grid),
        score,
        moves,
        won,
        keepPlaying,
        gameOver,
      };
      localStorage.setItem(STORAGE_STATE, JSON.stringify(payload));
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
      undoStack = [];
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

  function createTileEl(tile, r, c, animClass = '') {
    const outer = document.createElement('div');
    outer.className = 'g2048-tile';
    outer.dataset.tileId = String(tile.id);
    outer.style.setProperty('--row', String(r));
    outer.style.setProperty('--col', String(c));

    const inner = document.createElement('div');
    inner.className = `g2048-tile-inner ${tileClassForValue(tile.value)}${animClass ? ` ${animClass}` : ''}`;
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

    // 1) Slide surviving moved tiles to their new positions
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

    // 2) Slide both source tiles of each merge into destination, then replace with merged tile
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

    // 3) Spawn new random tile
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
    const undoBtn = $('#g2048-btn-undo');
    const undoCount = $('#g2048-undo-count');
    const overUndoBtn = $('#g2048-btn-over-undo');
    const soundLabel = $('#g2048-sound-label');
    const syncNote = $('#g2048-sync-note');

    if (scoreEl) scoreEl.textContent = score.toLocaleString('vi-VN');
    if (bestEl) bestEl.textContent = effBest.toLocaleString('vi-VN');
    if (maxTileEl) maxTileEl.textContent = maxTile > 0 ? String(maxTile) : '0';
    if (movesEl) movesEl.textContent = String(moves);
    if (bestTileEl) bestTileEl.textContent = effBestTile > 0 ? String(effBestTile) : '—';

    if (goalEl) {
      let nextGoal = 2048;
      if (maxTile >= 2048) nextGoal = maxTile * 2;
      goalEl.textContent = `Mục tiêu: ${nextGoal}`;
    }

    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (undoCount) undoCount.textContent = undoStack.length > 0 ? `(${undoStack.length})` : '';
    if (overUndoBtn) overUndoBtn.hidden = undoStack.length === 0;
    if (soundLabel) soundLabel.textContent = soundEnabled ? '🔊 Âm thanh' : '🔇 Tắt âm';

    if (syncNote) {
      const acc = cfg.getAccount ? cfg.getAccount() : {};
      syncNote.textContent = acc.token
        ? 'Kỷ lục đang được đồng bộ tự động vào tài khoản DrakenGame.'
        : 'Đang chơi khách: kỷ lục lưu trên trình duyệt. Đăng nhập để lên bảng xếp hạng!';
    }

    const winOverlay = $('#g2048-overlay-win');
    const overOverlay = $('#g2048-overlay-over');
    if (winOverlay) winOverlay.hidden = !(won && !keepPlaying && !gameOver);
    if (overOverlay) {
      overOverlay.hidden = !gameOver;
      if (gameOver) {
        const sum = $('#g2048-over-summary');
        if (sum) {
          sum.textContent = `Điểm: ${score.toLocaleString('vi-VN')} · Ô lớn nhất: ${maxTile} · ${moves} lượt đi`;
        }
      }
    }

    if (cfg.onBestUpdated) {
      cfg.onBestUpdated({ best2048: effBest, best2048Tile: effBestTile });
    }
  }

  // ---------------- Move Execution ----------------
  function move(direction) {
    if (gameOver) return false;
    if (won && !keepPlaying) return false;

    const prevSnapshot = {
      grid: cloneGridValues(grid),
      score,
      moves,
      won,
      keepPlaying,
    };

    const nextGrid = createEmptyGrid();
    const movedTiles = [];
    const merges = [];
    let moved = false;
    let gained = 0;
    let highestMerged = 0;

    for (let i = 0; i < SIZE; i++) {
      // Extract line in traversal order (from destination edge outward)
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

    undoStack.push(prevSnapshot);
    if (undoStack.length > MAX_UNDO) undoStack.shift();

    grid = nextGrid;
    score += gained;
    moves += 1;

    const spawned = spawnRandomTile();
    const justWon = !won && highestMerged >= 2048;
    if (justWon) won = true;

    const noMovesLeft = !hasMovesAvailable();
    if (noMovesLeft) gameOver = true;

    animateBoardTransition({ movedTiles, merges, spawned });
    if (gained > 0) showScoreDelta(gained);

    if (justWon) {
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
    scheduleServerSync(justWon || gameOver);
    return true;
  }

  function startNewGame() {
    grid = createEmptyGrid();
    score = 0;
    moves = 0;
    won = false;
    keepPlaying = false;
    gameOver = false;
    undoStack = [];
    spawnRandomTile();
    spawnRandomTile();
    renderBoardFull();
    updateHud();
    saveLocalState();
  }

  function undoMove() {
    if (!undoStack.length) return;
    const snap = undoStack.pop();
    grid = restoreGridFromValues(snap.grid);
    score = snap.score;
    moves = snap.moves;
    won = snap.won;
    keepPlaying = snap.keepPlaying;
    gameOver = false;
    renderBoardFull();
    updateHud();
    saveLocalState();
    playSlideSfx();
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

  // ---------------- Input Handlers (Keyboard + Touch/Pointer Swipe) ----------------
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

    if ((key === 'z' || key === 'Z') && !e.altKey) {
      e.preventDefault();
      undoMove();
      return;
    }

    if ((key === 'r' || key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      startNewGame();
    }
  }

  function bindBoardSwipe(board) {
    if (!board) return;
    let startX = null;
    let startY = null;
    let activePointerId = null;

    board.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      startX = e.clientX;
      startY = e.clientY;
      activePointerId = e.pointerId;
    });

    board.addEventListener('pointerup', (e) => {
      if (activePointerId !== e.pointerId || startX === null || startY === null) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      startX = null;
      startY = null;
      activePointerId = null;

      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (Math.max(absX, absY) < 26) return;
      if (absX > absY) move(dx > 0 ? 'right' : 'left');
      else move(dy > 0 ? 'down' : 'up');
    });

    board.addEventListener('pointercancel', () => {
      startX = null;
      startY = null;
      activePointerId = null;
    });
  }

  function bindControls() {
    const btnNew = $('#g2048-btn-new');
    const btnWinNew = $('#g2048-btn-win-new');
    const btnRetry = $('#g2048-btn-retry');
    const btnContinue = $('#g2048-btn-continue');
    const btnUndo = $('#g2048-btn-undo');
    const btnOverUndo = $('#g2048-btn-over-undo');
    const btnSound = $('#g2048-btn-sound');
    const btnRefreshLb = $('#g2048-btn-refresh-lb');

    if (btnNew) btnNew.addEventListener('click', startNewGame);
    if (btnWinNew) btnWinNew.addEventListener('click', startNewGame);
    if (btnRetry) btnRetry.addEventListener('click', startNewGame);
    if (btnContinue) {
      btnContinue.addEventListener('click', () => {
        keepPlaying = true;
        updateHud();
        saveLocalState();
      });
    }
    if (btnUndo) btnUndo.addEventListener('click', undoMove);
    if (btnOverUndo) btnOverUndo.addEventListener('click', undoMove);
    if (btnSound) {
      btnSound.addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        localStorage.setItem(STORAGE_SOUND, soundEnabled ? 'on' : 'off');
        updateHud();
        if (soundEnabled) playSlideSfx();
      });
    }
    if (btnRefreshLb) btnRefreshLb.addEventListener('click', refreshLeaderboards);

    bindBoardSwipe($('#g2048-board'));
    document.addEventListener('keydown', onKeyDown);
  }

  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;

    bindControls();
    if (!loadLocalState()) {
      startNewGame();
    } else {
      renderBoardFull();
      updateHud();
    }
    refreshLeaderboards();
  }

  function onEnter() {
    updateHud();
    refreshLeaderboards();
  }

  function onLeave() {
    scheduleServerSync(true);
  }

  window.Draken2048 = {
    init,
    onEnter,
    onLeave,
    syncAccount,
    refreshLeaderboards,
    getLocalBest: () => localBest,
    getLocalBestTile: () => localBestTile,
  };
})();
