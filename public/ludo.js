(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CELL = 40; // 15 x 40 = 600px viewBox
  const STORAGE_SOUND = 'dg_ludo_sound_v1';
  const STORAGE_RECONNECT = 'dg_ludo_reconnect_v1';

  const COLOR_HEX = ['#ef4444', '#f5b82e', '#22c55e', '#3b82f6'];
  const COLOR_DARK = ['#991b1b', '#92400e', '#166534', '#1e40af'];
  const COLOR_LIGHT = ['#fecaca', '#fef08a', '#bbf7d0', '#bfdbfe'];
  const COLOR_NAMES = ['Đỏ', 'Vàng', 'Xanh lá', 'Xanh dương'];

  const START_POS = [0, 14, 28, 42];
  const GATE_POS = [55, 13, 27, 41];

  // Exact 56-square clockwise circular track on 15x15 cross grid (14 per quadrant)
  const TRACK_COORDS = [
    // Quadrant 0: Red Start (0,6) -> right -> up -> Yellow Gate (7,0)
    [0, 6], [1, 6], [2, 6], [3, 6], [4, 6], [5, 6], [6, 6],
    [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0], [7, 0],
    // Quadrant 1: Yellow Start (8,0) -> down -> right -> Green Gate (14,7)
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 6],
    [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6], [14, 7],
    // Quadrant 2: Green Start (14,8) -> left -> down -> Blue Gate (7,14)
    [14, 8], [13, 8], [12, 8], [11, 8], [10, 8], [9, 8], [8, 8],
    [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14], [7, 14],
    // Quadrant 3: Blue Start (6,14) -> up -> left -> Red Gate (0,7)
    [6, 14], [6, 13], [6, 12], [6, 11], [6, 10], [6, 9], [6, 8],
    [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8], [0, 7],
  ];

  // 6 Home Column steps (1..6) for each color heading toward center (7,7)
  const HOME_COORDS = {
    0: [null, [1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]],
    1: [null, [7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6]],
    2: [null, [13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [8, 7]],
    3: [null, [7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8]],
  };

  // 4 stable slots per color yard (centered symmetrically inside each 6x6 corner)
  const STABLE_COORDS = {
    0: [[1.5, 1.5], [3.5, 1.5], [1.5, 3.5], [3.5, 3.5]],
    1: [[10.5, 1.5], [12.5, 1.5], [10.5, 3.5], [12.5, 3.5]],
    2: [[10.5, 10.5], [12.5, 10.5], [10.5, 12.5], [12.5, 12.5]],
    3: [[1.5, 10.5], [3.5, 10.5], [1.5, 12.5], [3.5, 12.5]],
  };

  const DIE_PIPS = {
    1: [4],
    2: [2, 6],
    3: [2, 4, 6],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
  };

  let cfg = {
    apiBase: () => window.location.origin,
    toast: () => {},
    createAvatarNode: null,
    renderAvatarElement: null,
    confirmSurrender: null,
    getSocket: () => null,
    getAccount: () => ({ username: null, isGuest: true, ludoWins: 0, ludoLosses: 0 }),
    onStatsUpdated: () => {},
    isActiveScreen: () => false,
  };

  let initialized = false;
  let boundSocket = null;
  let soundEnabled = localStorage.getItem(STORAGE_SOUND) !== 'off';
  let audioCtx = null;

  let view = 'lobby'; // 'lobby' | 'room' | 'searching' | 'match'
  let aiPlayerCount = 4;
  let queuePlayerCount = 2;
  let queueStartedAt = 0;
  let queueTimerId = null;
  let turnTimerId = null;
  let bannerTimerId = null;
  let animatingPieceKey = null;
  let lastPointerType = 'mouse';
  let syncedTurnSeq = 0;

  const game = {
    room: null,
    matchId: null,
    myColor: null,
    reconnectToken: null,
    state: null,
    players: [],
    validMoves: [],
    turnDeadline: null,
    turnDurationMs: 20000,
    isSoloVsBot: false,
    rolling: false,
    previewMove: null,
    logs: [],
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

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

  function playTone(freq, dur, type = 'triangle', gainVal = 0.045, delay = 0) {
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

  function playDiceSfx() {
    [240, 320, 410, 520].forEach((f, idx) => playTone(f, 0.045, 'square', 0.022, idx * 0.04));
  }
  function playHopSfx() {
    playTone(520, 0.055, 'triangle', 0.038);
  }
  function playKickSfx() {
    playTone(220, 0.14, 'sawtooth', 0.055, 0);
    playTone(130, 0.2, 'sawtooth', 0.045, 0.08);
  }
  function playHomeSfx() {
    playTone(587, 0.11, 'triangle', 0.05, 0);
    playTone(880, 0.16, 'triangle', 0.05, 0.08);
  }
  function playWinSfx() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => playTone(f, 0.24, 'triangle', 0.06, idx * 0.09));
  }

  // ---------------- Reconnect Storage ----------------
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

  // ---------------- SVG Coordinate Helpers ----------------
  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function cellCenter(col, row) {
    return { x: col * CELL + CELL / 2, y: row * CELL + CELL / 2 };
  }

  function piecePixelCenter(piece) {
    if (piece.state === 'STABLE') {
      const [col, row] = STABLE_COORDS[piece.color][piece.id];
      return { x: col * CELL + CELL / 2, y: row * CELL + CELL / 2 };
    }
    if (piece.state === 'TRACK' && piece.position !== null) {
      const [col, row] = TRACK_COORDS[piece.position];
      return cellCenter(col, row);
    }
    if (piece.state === 'HOME' && piece.homeStep !== null) {
      const [col, row] = HOME_COORDS[piece.color][piece.homeStep];
      return cellCenter(col, row);
    }
    return { x: 300, y: 300 };
  }

  function stepNodeCenter(node) {
    if (node.state === 'TRACK') {
      const [col, row] = TRACK_COORDS[node.position];
      return cellCenter(col, row);
    }
    const [col, row] = HOME_COORDS[node.color][node.homeStep];
    return cellCenter(col, row);
  }

  // ---------------- Static SVG Board Construction ----------------
  function buildBoardSvg() {
    const svg = $('#ludo-svg');
    if (!svg || svg.dataset.built === '1') return;
    svg.dataset.built = '1';
    svg.innerHTML = '';

    // Defs for subtle glows
    const defs = svgEl('defs');
    const bgGrad = svgEl('radialGradient', { id: 'ludo-bg-grad', cx: '50%', cy: '50%', r: '70%' });
    bgGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#102136' }));
    bgGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#07101b' }));
    defs.appendChild(bgGrad);
    svg.appendChild(defs);

    const staticLayer = svgEl('g', { id: 'ludo-static-layer' });
    staticLayer.appendChild(svgEl('rect', { x: 0, y: 0, width: 600, height: 600, fill: 'url(#ludo-bg-grad)' }));

    // 4 Corner Yards (Stables)
    const yards = [
      { c: 0, x: 0, y: 0, label: 'ĐỎ' },
      { c: 1, x: 9 * CELL, y: 0, label: 'VÀNG' },
      { c: 2, x: 9 * CELL, y: 9 * CELL, label: 'XANH LÁ' },
      { c: 3, x: 0, y: 9 * CELL, label: 'XANH DƯƠNG' },
    ];
    for (const yd of yards) {
      staticLayer.appendChild(svgEl('rect', {
        x: yd.x + 4,
        y: yd.y + 4,
        width: 6 * CELL - 8,
        height: 6 * CELL - 8,
        rx: 14,
        fill: COLOR_HEX[yd.c],
        'fill-opacity': 0.14,
        stroke: COLOR_HEX[yd.c],
        'stroke-opacity': 0.55,
        'stroke-width': 2,
      }));
      // Inner yard pad
      staticLayer.appendChild(svgEl('rect', {
        x: yd.x + 22,
        y: yd.y + 22,
        width: 6 * CELL - 44,
        height: 6 * CELL - 44,
        rx: 12,
        fill: '#081320',
        stroke: COLOR_HEX[yd.c],
        'stroke-opacity': 0.3,
        'stroke-width': 1.2,
      }));
      // 4 horse home pads inside yard
      for (const [sc, sr] of STABLE_COORDS[yd.c]) {
        const pt = { x: sc * CELL + CELL / 2, y: sr * CELL + CELL / 2 };
        staticLayer.appendChild(svgEl('circle', {
          cx: pt.x,
          cy: pt.y,
          r: 17,
          fill: COLOR_HEX[yd.c],
          'fill-opacity': 0.18,
          stroke: COLOR_HEX[yd.c],
          'stroke-opacity': 0.55,
          'stroke-width': 1.5,
        }));
      }
      const lbl = svgEl('text', {
        x: yd.x + 3 * CELL,
        y: yd.y + (yd.y === 0 ? 16 : 6 * CELL - 8),
        'text-anchor': 'middle',
        fill: COLOR_LIGHT[yd.c],
        'font-size': 10,
        'font-weight': 700,
        'font-family': 'JetBrains Mono, monospace',
        'letter-spacing': '1px',
      });
      lbl.textContent = yd.label;
      staticLayer.appendChild(lbl);
    }

    // 56 Main Track Squares
    const startArrows = { 0: '→', 14: '↓', 28: '←', 42: '↑' };
    const gateArrows = { 55: '▸', 13: '▾', 27: '◂', 41: '▴' };

    for (let i = 0; i < TRACK_COORDS.length; i++) {
      const [col, row] = TRACK_COORDS[i];
      const startColor = START_POS.indexOf(i);
      const gateColor = GATE_POS.indexOf(i);

      let fill = '#0f2034';
      let stroke = '#223953';
      let fillOp = 1;

      if (startColor !== -1) {
        fill = COLOR_HEX[startColor];
        fillOp = 0.35;
        stroke = COLOR_HEX[startColor];
      } else if (gateColor !== -1) {
        fill = COLOR_HEX[gateColor];
        fillOp = 0.15;
        stroke = COLOR_HEX[gateColor];
      }

      staticLayer.appendChild(svgEl('rect', {
        x: col * CELL + 2,
        y: row * CELL + 2,
        width: CELL - 4,
        height: CELL - 4,
        rx: 6,
        fill,
        'fill-opacity': fillOp,
        stroke,
        'stroke-width': startColor !== -1 ? 2 : 1.1,
      }));

      const ctr = cellCenter(col, row);
      if (startColor !== -1) {
        const arr = svgEl('text', {
          x: ctr.x,
          y: ctr.y + 5,
          'text-anchor': 'middle',
          fill: COLOR_LIGHT[startColor],
          'font-size': 17,
          'font-weight': 800,
        });
        arr.textContent = startArrows[i];
        staticLayer.appendChild(arr);
      } else if (gateColor !== -1) {
        const arr = svgEl('text', {
          x: ctr.x,
          y: ctr.y + 5,
          'text-anchor': 'middle',
          fill: COLOR_HEX[gateColor],
          'font-size': 16,
          'font-weight': 800,
        });
        arr.textContent = gateArrows[i];
        staticLayer.appendChild(arr);
      } else {
        // Subtle dot on regular track squares
        staticLayer.appendChild(svgEl('circle', {
          cx: ctr.x,
          cy: ctr.y,
          r: 2.2,
          fill: 'rgba(148, 163, 184, 0.25)',
        }));
      }
    }

    // 4 Home Columns (steps 1..6 numbered clearly; steps 3..6 accented as winning zone)
    for (let c = 0; c < 4; c++) {
      for (let step = 1; step <= 6; step++) {
        const [col, row] = HOME_COORDS[c][step];
        const isWinZone = step >= 3;
        staticLayer.appendChild(svgEl('rect', {
          x: col * CELL + 2,
          y: row * CELL + 2,
          width: CELL - 4,
          height: CELL - 4,
          rx: 6,
          fill: COLOR_HEX[c],
          'fill-opacity': isWinZone ? 0.34 : 0.19,
          stroke: COLOR_HEX[c],
          'stroke-opacity': isWinZone ? 0.9 : 0.55,
          'stroke-width': isWinZone ? 1.8 : 1.1,
        }));
        const ctr = cellCenter(col, row);
        const num = svgEl('text', {
          x: ctr.x,
          y: ctr.y + 4.5,
          'text-anchor': 'middle',
          fill: COLOR_LIGHT[c],
          'font-size': 12.5,
          'font-weight': 800,
          'font-family': 'JetBrains Mono, monospace',
          opacity: 0.9,
        });
        num.textContent = String(step);
        staticLayer.appendChild(num);
      }
    }

    // Center Victory Emblem at (7, 7)
    const cx = 7 * CELL + CELL / 2;
    const cy = 7 * CELL + CELL / 2;
    staticLayer.appendChild(svgEl('rect', {
      x: 7 * CELL + 1,
      y: 7 * CELL + 1,
      width: CELL - 2,
      height: CELL - 2,
      rx: 8,
      fill: '#1e1608',
      stroke: '#f5b82e',
      'stroke-width': 2,
    }));
    const star = svgEl('text', {
      x: cx,
      y: cy + 6,
      'text-anchor': 'middle',
      fill: '#fde047',
      'font-size': 20,
    });
    star.textContent = '★';
    staticLayer.appendChild(star);

    svg.appendChild(staticLayer);
    svg.appendChild(svgEl('g', { id: 'ludo-preview-layer' }));
    svg.appendChild(svgEl('g', { id: 'ludo-fx-layer' }));
    svg.appendChild(svgEl('g', { id: 'ludo-pieces-layer' }));
  }

  // ---------------- Piece & Preview Rendering ----------------
  function renderPreview(move) {
    const layer = $('#ludo-preview-layer');
    if (!layer) return;
    layer.innerHTML = '';
    if (!move || !Array.isArray(move.path) || !move.path.length) return;

    // Dotted path breadcrumbs
    for (let i = 0; i < move.path.length - 1; i++) {
      const pt = stepNodeCenter(move.path[i]);
      layer.appendChild(svgEl('circle', {
        cx: pt.x,
        cy: pt.y,
        r: 5,
        fill: COLOR_LIGHT[move.color],
        opacity: 0.7,
      }));
    }

    const dest = stepNodeCenter(move.path[move.path.length - 1]);
    const isKick = Boolean(move.captured);
    const destRect = svgEl('rect', {
      x: dest.x - 19,
      y: dest.y - 19,
      width: 38,
      height: 38,
      rx: 8,
      fill: isKick ? 'rgba(239, 68, 68, 0.38)' : 'rgba(253, 224, 71, 0.34)',
      stroke: isKick ? '#ff4d4d' : '#fde047',
      'stroke-width': 2.5,
      'stroke-dasharray': isKick ? '4 2' : 'none',
      style: 'cursor: pointer;',
    });
    destRect.addEventListener('click', (e) => {
      e.stopPropagation();
      sendMove(move.pieceId);
    });
    layer.appendChild(destRect);

    if (isKick) {
      const badge = svgEl('text', {
        x: dest.x,
        y: Math.max(16, dest.y - 22),
        'text-anchor': 'middle',
        fill: '#fca5a5',
        'font-size': 10.5,
        'font-weight': 800,
        'font-family': 'JetBrains Mono, monospace',
        'pointer-events': 'none',
      });
      badge.textContent = '⚡ ĐÁ QUÂN!';
      layer.appendChild(badge);
    }
  }

  function spawnKickFx(pos) {
    const fxLayer = $('#ludo-fx-layer');
    if (!fxLayer || pos === null || pos === undefined) return;
    const [col, row] = TRACK_COORDS[pos];
    const pt = cellCenter(col, row);
    const ring = svgEl('circle', {
      cx: pt.x,
      cy: pt.y,
      r: 18,
      fill: 'rgba(255, 122, 26, 0.35)',
      stroke: '#ff7a1a',
      'stroke-width': 3,
      class: 'ludo-kick-fx',
    });
    fxLayer.appendChild(ring);
    setTimeout(() => ring.remove(), 600);
  }

  function renderPieces() {
    const layer = $('#ludo-pieces-layer');
    if (!layer || !game.state) return;
    layer.innerHTML = '';

    const movableMap = new Map();
    if (game.state.phase === 'MOVE' && game.state.currentColor === game.myColor) {
      for (const m of game.validMoves) {
        movableMap.set(`${m.color}:${m.pieceId}`, m);
      }
    }

    // Draw non-movable first, movable on top for easy clicking/tapping
    const sortedPieces = game.state.pieces.slice().sort((a, b) => {
      const aMov = movableMap.has(`${a.color}:${a.id}`) ? 1 : 0;
      const bMov = movableMap.has(`${b.color}:${b.id}`) ? 1 : 0;
      return aMov - bMov;
    });

    for (const p of sortedPieces) {
      const key = `${p.color}:${p.id}`;
      const move = movableMap.get(key) || null;
      const pt = piecePixelCenter(p);

      const g = svgEl('g', {
        class: `ludo-piece-group${move ? ' is-movable' : ''}`,
        'data-piece-key': key,
        transform: `translate(${pt.x}, ${pt.y})`,
      });

      if (move) {
        g.appendChild(svgEl('circle', {
          cx: 0,
          cy: 0,
          r: 18,
          fill: 'none',
          stroke: '#fde047',
          'stroke-width': 2.6,
          class: 'ludo-piece-halo',
        }));
      }

      const body = svgEl('g', { class: 'ludo-piece-body' });
      // Drop shadow
      body.appendChild(svgEl('ellipse', { cx: 0, cy: 11, rx: 12, ry: 4.5, fill: 'rgba(0,0,0,0.48)' }));
      // Token base
      body.appendChild(svgEl('circle', {
        cx: 0,
        cy: 0,
        r: 14,
        fill: COLOR_HEX[p.color],
        stroke: '#ffffff',
        'stroke-width': move ? 2.4 : 1.7,
      }));
      // Inner dark rim
      body.appendChild(svgEl('circle', {
        cx: 0,
        cy: 0,
        r: 10.5,
        fill: COLOR_DARK[p.color],
        'fill-opacity': 0.55,
      }));
      // Knight/Horse icon
      const knight = svgEl('text', {
        x: 0,
        y: 5.5,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': 16,
        'font-weight': 700,
        'pointer-events': 'none',
      });
      knight.textContent = '♞';
      body.appendChild(knight);

      // Enlarged invisible hit target for effortless mobile tapping
      g.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 21, fill: 'transparent' }));
      g.appendChild(body);

      if (move) {
        g.addEventListener('pointerdown', (e) => {
          lastPointerType = e.pointerType || 'mouse';
        });
        g.addEventListener('mouseenter', () => {
          if (lastPointerType === 'touch') return;
          game.previewMove = move;
          renderPreview(move);
        });
        g.addEventListener('mouseleave', () => {
          if (lastPointerType === 'touch') return;
          if (game.previewMove === move) {
            game.previewMove = null;
            renderPreview(null);
          }
        });
        g.addEventListener('click', (e) => {
          e.stopPropagation();
          // On touch with multiple choices: 1st tap previews destination, 2nd tap (or tapping destination) moves!
          if (lastPointerType === 'touch' && game.validMoves.length > 1) {
            if (!game.previewMove || game.previewMove.pieceId !== move.pieceId) {
              game.previewMove = move;
              renderPreview(move);
              const hint = $('#ludo-action-hint');
              if (hint) {
                hint.textContent = move.captured
                  ? '⚡ Có thể ĐÁ QUÂN đối thủ! Chạm lại quân hoặc ô đích để đi.'
                  : 'Đã chọn quân — chạm lại quân hoặc chạm ô đích màu vàng để di chuyển.';
              }
              return;
            }
          }
          sendMove(move.pieceId);
        });
      }

      layer.appendChild(g);
    }
  }

  function animatePieceHop(color, pieceId, path, onDone) {
    const key = `${color}:${pieceId}`;
    const el = document.querySelector(`#ludo-pieces-layer .ludo-piece-group[data-piece-key="${key}"]`);
    if (!el || !Array.isArray(path) || path.length === 0) {
      if (onDone) onDone();
      return;
    }

    animatingPieceKey = key;
    let stepIdx = 0;

    function nextHop() {
      if (stepIdx >= path.length) {
        animatingPieceKey = null;
        if (onDone) onDone();
        return;
      }
      const pt = stepNodeCenter(path[stepIdx]);
      el.setAttribute('transform', `translate(${pt.x}, ${pt.y - 6})`);
      playHopSfx();
      setTimeout(() => {
        el.setAttribute('transform', `translate(${pt.x}, ${pt.y})`);
        stepIdx++;
        setTimeout(nextHop, 65);
      }, 55);
    }

    nextHop();
  }

  // ---------------- UI State Rendering ----------------
  function showBoardBanner(text, ms = 2200) {
    const el = $('#ludo-board-banner');
    if (!el) return;
    clearTimeout(bannerTimerId);
    if (!text) {
      el.hidden = true;
      return;
    }
    el.textContent = text;
    el.hidden = false;
    if (ms > 0) {
      bannerTimerId = setTimeout(() => { el.hidden = true; }, ms);
    }
  }

  function addLog(color, text) {
    game.logs.unshift({ color, text });
    if (game.logs.length > 24) game.logs.pop();
    const list = $('#ludo-log-list');
    if (!list) return;
    list.innerHTML = '';
    for (const item of game.logs) {
      const div = document.createElement('div');
      div.className = `ludo-log-item c-${item.color}`;
      div.textContent = item.text;
      list.appendChild(div);
    }
  }

  function renderDie(val, { rolling = false } = {}) {
    const die = $('#ludo-die');
    if (!die) return;
    const v = val >= 1 && val <= 6 ? val : 6;
    die.dataset.val = String(v);
    die.classList.toggle('is-rolling', Boolean(rolling));
    die.classList.toggle('is-bonus', !rolling && (v === 1 || v === 6));
    const onSet = new Set(DIE_PIPS[v] || []);
    const pips = die.querySelectorAll('.ludo-pip');
    pips.forEach((p, idx) => p.classList.toggle('on', onSet.has(idx)));
  }

  function renderPlayersPanel() {
    const host = $('#ludo-players-panel');
    if (!host || !game.state) return;
    host.innerHTML = '';

    for (const pl of game.players) {
      const isActive = game.state.phase !== 'FINISHED' && game.state.currentColor === pl.color;
      const chip = document.createElement('div');
      chip.className = `ludo-player-chip c-${pl.color}${isActive ? ' is-active' : ''}`;

      const dot = document.createElement('span');
      dot.className = `ludo-color-dot c-${pl.color}`;

      const meta = document.createElement('div');
      meta.className = 'ludo-chip-meta';

      const name = document.createElement('span');
      name.className = 'ludo-chip-name';
      name.textContent = `${pl.user.username}${pl.color === game.myColor ? ' (Bạn)' : ''}`;

      const sub = document.createElement('span');
      sub.className = 'ludo-chip-sub';
      sub.textContent = `Chuồng ${pl.homeCount}/4 · Đá ${pl.kicks}${!pl.online ? ' · Mất mạng' : ''}`;

      meta.append(name, sub);
      chip.append(dot, meta);
      host.appendChild(chip);
    }
  }

  function renderTurnAndDice() {
    if (!game.state) return;
    const curColor = game.state.currentColor;
    const curPlayer = game.players.find((p) => p.color === curColor);
    const isMyTurn = curColor === game.myColor && game.state.phase !== 'FINISHED';

    const label = $('#ludo-turn-label');
    if (label) {
      if (game.state.phase === 'FINISHED') {
        label.textContent = 'Trận đấu đã kết thúc';
      } else if (isMyTurn) {
        label.textContent = game.state.phase === 'ROLL' ? 'Lượt của bạn — Tung xúc xắc!' : 'Lượt của bạn — Chọn ngựa đi!';
      } else {
        label.textContent = `Lượt của ${curPlayer ? curPlayer.user.username : COLOR_NAMES[curColor]} (${COLOR_NAMES[curColor]})`;
      }
    }

    const rollBtn = $('#ludo-btn-roll');
    if (rollBtn) {
      const canRoll = isMyTurn && game.state.phase === 'ROLL' && !game.rolling;
      rollBtn.disabled = !canRoll;
      rollBtn.textContent = canRoll ? '🎲 TUNG XÚC XẮC' : (isMyTurn && game.state.phase === 'MOVE' ? 'Chọn quân sáng trên bàn' : 'Chờ lượt...');
    }

    const hint = $('#ludo-action-hint');
    if (hint) {
      if (isMyTurn && game.state.phase === 'MOVE') {
        hint.textContent = `Bạn tung được ${game.state.lastDice}. Chạm vào một quân đang phát sáng để di chuyển (${game.validMoves.length} lựa chọn).`;
      } else if (isMyTurn && game.state.phase === 'ROLL') {
        hint.textContent = 'Tung 1 hoặc 6 để xuất chuồng và nhận thêm lượt (3 lần liên tiếp sẽ mất lượt).';
      } else {
        hint.textContent = 'Cờ Cá Ngựa: Đưa đủ 4 quân lên các bậc 3, 4, 5, 6 trong chuồng để thắng.';
      }
    }

    const soundBtn = $('#ludo-sound-label');
    if (soundBtn) soundBtn.textContent = soundEnabled ? '🔊 Âm thanh' : '🔇 Tắt âm';
  }

  function startTurnCountdown() {
    clearInterval(turnTimerId);
    const badge = $('#ludo-timer-badge');
    if (!badge) return;

    const tick = () => {
      if (!game.turnDeadline || !game.state || game.state.phase === 'FINISHED') {
        badge.textContent = '—';
        badge.classList.remove('is-danger');
        return;
      }
      const rem = Math.max(0, Math.ceil((game.turnDeadline - Date.now()) / 1000));
      badge.textContent = `${rem}s`;
      badge.classList.toggle('is-danger', rem <= 5);
    };
    tick();
    turnTimerId = setInterval(tick, 250);
  }

  function syncViewVisibility() {
    $('#ludo-view-lobby').hidden = view !== 'lobby';
    $('#ludo-view-room').hidden = view !== 'room';
    $('#ludo-view-searching').hidden = view !== 'searching';
    $('#ludo-view-match').hidden = view !== 'match';

    const screen = $('#screen-ludo');
    if (screen) {
      const wasMatch = screen.classList.contains('ludo-in-match');
      screen.classList.toggle('ludo-in-match', view === 'match');
      if (view === 'match' && !wasMatch) {
        try { window.scrollTo(0, 0); } catch {}
      }
    }
  }

  function renderRoomState(room) {
    game.room = room;
    view = 'room';
    syncViewVisibility();

    const codeBox = $('#ludo-room-code');
    if (codeBox) {
      codeBox.innerHTML = String(room.code || '-----')
        .split('')
        .map((ch) => `<span class="code-tile">${ch}</span>`)
        .join('');
    }

    const seatsEl = $('#ludo-room-seats');
    if (seatsEl) {
      seatsEl.innerHTML = '';
      for (const seat of room.seats) {
        const card = document.createElement('div');
        card.className = `ludo-seat-card c-${seat.color}`;

        const pill = document.createElement('span');
        pill.className = `ludo-seat-color-pill c-${seat.color}`;
        pill.textContent = seat.colorName.toUpperCase();

        const av = document.createElement('div');
        av.className = 'avatar-circle avatar-sm';
        if (seat.type === 'empty') {
          av.textContent = '+';
        } else if (cfg.renderAvatarElement && seat.user) {
          cfg.renderAvatarElement(av, seat.user.avatar, seat.user.username);
        }

        const name = document.createElement('div');
        name.className = 'ludo-seat-name';
        name.textContent =
          seat.type === 'empty'
            ? 'Ghế trống'
            : `${seat.user.username}${seat.isSelf ? ' (Bạn)' : ''}`;

        const status = document.createElement('div');
        status.className = 'ludo-seat-status';
        status.textContent =
          seat.type === 'human'
            ? (seat.isHost ? 'Chủ phòng' : 'Người chơi')
            : seat.type === 'bot'
              ? 'Máy AI tự động'
              : 'Chờ người hoặc thêm Bot';

        card.append(pill, av, name, status);

        if (room.isHost && !seat.isHost) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = seat.type === 'human' ? 'btn-danger-outline ludo-seat-btn' : 'btn-outline ludo-seat-btn';
          if (seat.type === 'empty') {
            btn.textContent = '+ Thêm Bot';
            btn.addEventListener('click', () => {
              const s = requireSocket();
              if (s) s.emit('ludo_toggle_bot', { color: seat.color });
            });
          } else if (seat.type === 'bot') {
            btn.textContent = '× Bỏ Bot';
            btn.addEventListener('click', () => {
              const s = requireSocket();
              if (s) s.emit('ludo_toggle_bot', { color: seat.color });
            });
          } else {
            btn.textContent = 'Mời ra';
            btn.addEventListener('click', () => {
              const s = requireSocket();
              if (s) s.emit('ludo_kick_seat', { color: seat.color });
            });
          }
          card.appendChild(btn);
        }

        seatsEl.appendChild(card);
      }
    }

    const statusText = $('#ludo-room-status');
    if (statusText) {
      statusText.textContent = room.readyCount >= 2
        ? `Đã có ${room.readyCount}/4 ghế — sẵn sàng bắt đầu!`
        : `Cần ít nhất 2 ghế (người chơi hoặc Bot) để bắt đầu (${room.readyCount}/4)`;
    }
    const startBtn = $('#ludo-btn-start-room');
    if (startBtn) {
      startBtn.hidden = !room.isHost;
      startBtn.disabled = room.readyCount < 2;
    }
    const leaveBtn = $('#ludo-btn-leave-room');
    if (leaveBtn) leaveBtn.textContent = room.isHost ? 'Hủy phòng' : 'Rời phòng';
  }

  function renderWinOverlay(payload) {
    const ov = $('#ludo-win-overlay');
    if (!ov) return;
    ov.hidden = false;

    const won = payload.outcome === 'win';
    if (won) playWinSfx();

    $('#ludo-win-badge').textContent = won ? '★ CHIẾN THẮNG ★' : 'KẾT THÚC VÁN ĐẤU';
    $('#ludo-win-title').textContent = won ? 'BẠN ĐÃ THẮNG!' : `${payload.winnerName} CHIẾN THẮNG!`;
    $('#ludo-win-sub').textContent =
      payload.reason === 'opponent_left'
        ? 'Đối thủ đã rời trận đấu.'
        : `Đội ${COLOR_NAMES[payload.winnerColor]} đã đưa đủ 4 quân về đích (bậc 3–6)!`;

    // Fireworks sparks
    const fw = $('#ludo-fireworks');
    if (fw) {
      fw.innerHTML = '';
      if (won) {
        const palette = ['#fde047', '#ff7a1a', '#20d3a8', '#ef4444', '#3b82f6'];
        for (let i = 0; i < 24; i++) {
          const sp = document.createElement('span');
          sp.className = 'ludo-spark';
          const angle = (i / 24) * Math.PI * 2;
          const dist = 70 + (i % 4) * 38;
          sp.style.left = `${25 + (i % 3) * 25}%`;
          sp.style.top = `${25 + ((i * 7) % 3) * 20}%`;
          sp.style.background = palette[i % palette.length];
          sp.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
          sp.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist)}px`);
          sp.style.animationDelay = `${(i % 6) * 0.18}s`;
          fw.appendChild(sp);
        }
      }
    }

    const list = $('#ludo-rankings');
    if (list) {
      list.innerHTML = '';
      (payload.rankings || []).forEach((r, idx) => {
        const row = document.createElement('div');
        row.className = `ludo-rank-row${r.isWinner ? ' is-winner' : ''}`;
        row.innerHTML = `
          <span><strong>#${idx + 1}</strong> · ${r.username} (${r.colorName})</span>
          <span class="text-teal">Chuồng ${r.homeCount}/4 · Đá ${r.kicks}</span>
        `;
        list.appendChild(row);
      });
    }
  }

  function applyFullSync(payload, { isFreshStart = false } = {}) {
    buildBoardSvg();
    view = 'match';
    game.matchId = payload.matchId;
    game.myColor = payload.myColor;
    game.reconnectToken = payload.reconnectToken || game.reconnectToken;
    game.state = payload.state;
    game.players = payload.players || [];
    game.validMoves = payload.validMoves || [];
    game.turnDeadline = payload.turnDeadline || null;
    game.turnDurationMs = payload.turnDurationMs || 20000;
    game.isSoloVsBot = Boolean(payload.isSoloVsBot);
    game.rolling = false;
    game.previewMove = null;

    saveReconnectInfo(game.matchId, game.reconnectToken);

    if (isFreshStart) {
      game.logs = [];
      const winOv = $('#ludo-win-overlay');
      if (winOv) winOv.hidden = true;
      addLog(game.myColor ?? 0, `Trận đấu bắt đầu! Bạn cầm quân màu ${COLOR_NAMES[game.myColor] || 'Đỏ'}.`);
    }

    syncViewVisibility();
    renderDie(game.state.lastDice || 6, { rolling: false });
    renderPreview(null);
    renderPieces();
    renderPlayersPanel();
    renderTurnAndDice();
    startTurnCountdown();
  }

  // ---------------- Leaderboard & Header Stats ----------------
  function updateMyRecordHeader() {
    const acc = cfg.getAccount ? cfg.getAccount() : {};
    const el = $('#ludo-my-record');
    if (el) el.textContent = `${acc.ludoWins || 0}T · ${acc.ludoLosses || 0}B`;
  }

  async function refreshLeaderboard() {
    const host = $('#ludo-leaderboard');
    if (!host) return;
    try {
      const res = await fetch(`${cfg.apiBase()}/api/games/ludo/leaderboard?limit=10`);
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data.leaderboard) ? data.leaderboard : [];
      host.innerHTML = '';
      if (!rows.length) {
        const p = document.createElement('p');
        p.className = 'g2048-lb-empty';
        p.textContent = 'Chưa có người chơi nào ghi nhận chiến thắng. Hãy là người đầu tiên!';
        host.appendChild(p);
        return;
      }
      const acc = cfg.getAccount ? cfg.getAccount() : {};
      rows.forEach((entry, idx) => {
        const row = document.createElement('div');
        row.className = `g2048-lb-row${acc.username && entry.username === acc.username ? ' is-me' : ''}`;
        const left = document.createElement('div');
        left.className = 'g2048-lb-left';
        const rank = document.createElement('span');
        rank.className = `g2048-lb-rank${idx < 3 ? ` rank-${idx + 1}` : ''}`;
        rank.textContent = `#${idx + 1}`;
        left.appendChild(rank);
        if (cfg.createAvatarNode) left.appendChild(cfg.createAvatarNode(entry.avatar, entry.username, 'avatar-xs'));
        const nm = document.createElement('span');
        nm.className = 'g2048-lb-name';
        nm.textContent = entry.username;
        left.appendChild(nm);

        const right = document.createElement('div');
        right.className = 'g2048-lb-right';
        const sc = document.createElement('span');
        sc.className = 'g2048-lb-score';
        sc.textContent = `${entry.wins}T · ${entry.losses}B`;
        right.appendChild(sc);

        row.append(left, right);
        host.appendChild(row);
      });
    } catch {}
  }

  // ---------------- Socket Actions & Listeners ----------------
  function requireSocket() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (!s || !s.connected) {
      if (cfg.toast) cfg.toast('Chưa kết nối được máy chủ. Vui lòng thử lại sau vài giây.');
      return null;
    }
    bindSocket(s);
    return s;
  }

  function sendRoll() {
    if (!game.matchId || !game.state) return;
    if (game.state.phase !== 'ROLL' || game.state.currentColor !== game.myColor || game.rolling) return;
    const s = requireSocket();
    if (!s) return;
    game.rolling = true;
    renderDie(game.state.lastDice || 6, { rolling: true });
    renderTurnAndDice();
    playDiceSfx();
    s.emit('ludo_roll', { matchId: game.matchId });
  }

  function sendMove(pieceId) {
    if (!game.matchId || !game.state) return;
    if (game.state.phase !== 'MOVE' || game.state.currentColor !== game.myColor) return;
    const s = requireSocket();
    if (!s) return;
    game.previewMove = null;
    renderPreview(null);
    s.emit('ludo_move', { matchId: game.matchId, pieceId });
  }

  function bindSocket(socket) {
    if (!socket || boundSocket === socket) return;
    boundSocket = socket;

    socket.on('connect', () => {
      const saved = loadReconnectInfo();
      if (saved && saved.matchId && saved.token && cfg.isActiveScreen && cfg.isActiveScreen()) {
        socket.emit('ludo_reconnect', { matchId: saved.matchId, reconnectToken: saved.token });
      }
    });

    socket.on('ludo_error', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('ludo_notice', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
    });

    socket.on('ludo_room_state', (room) => renderRoomState(room));

    socket.on('ludo_room_closed', ({ message } = {}) => {
      if (message && cfg.toast) cfg.toast(message);
      game.room = null;
      view = 'lobby';
      syncViewVisibility();
    });

    socket.on('ludo_queue_joined', ({ playerCount } = {}) => {
      view = 'searching';
      syncViewVisibility();
      clearInterval(queueTimerId);
      queueStartedAt = Date.now();
      const lbl = $('#ludo-queue-label');
      if (lbl) lbl.textContent = `ĐANG TÌM TRẬN · CỜ CÁ NGỰA ${playerCount || 2} NGƯỜI`;
      const timerEl = $('#ludo-queue-timer');
      queueTimerId = setInterval(() => {
        const sec = Math.floor((Date.now() - queueStartedAt) / 1000);
        if (timerEl) {
          timerEl.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
        }
      }, 500);
    });

    socket.on('ludo_queue_left', () => {
      clearInterval(queueTimerId);
      if (view === 'searching') {
        view = 'lobby';
        syncViewVisibility();
      }
    });

    socket.on('ludo_match_start', (payload) => {
      clearInterval(queueTimerId);
      applyFullSync(payload, { isFreshStart: true });
    });

    socket.on('ludo_state_sync', (payload) => {
      applyFullSync(payload, { isFreshStart: false });
      if (cfg.toast) cfg.toast('Đã khôi phục ván Cờ Cá Ngựa của bạn!');
    });

    socket.on('ludo_reconnect_failed', () => {
      clearReconnectInfo();
    });

    socket.on('ludo_dice_rolled', (data) => {
      if (!game.matchId || data.matchId !== game.matchId) return;
      game.rolling = false;
      game.state = data.state;
      game.validMoves = data.validMoves || [];
      game.turnDeadline = data.turnDeadline || null;

      playDiceSfx();
      renderDie(data.dice, { rolling: false });

      const who = game.players.find((p) => p.color === data.rolledBy);
      const whoName = who ? who.user.username : COLOR_NAMES[data.rolledBy];

      if (data.tripleBonusForfeit) {
        showBoardBanner(`${whoName} tung 1/6 lần thứ 3 liên tiếp — Mất lượt!`, 1800);
        addLog(data.rolledBy, `${whoName} tung ${data.dice} (lần 3 liên tiếp 1/6) → Mất lượt!`);
      } else if (data.noMoves) {
        showBoardBanner(`${whoName} tung ${data.dice} — Không có nước đi`, 1300);
        addLog(data.rolledBy, `${whoName} tung ${data.dice} — Không có nước đi hợp lệ.`);
      } else {
        addLog(data.rolledBy, `${whoName} tung được ${data.dice}.`);
      }

      renderPieces();
      renderPlayersPanel();
      renderTurnAndDice();
      startTurnCountdown();
    });

    socket.on('ludo_piece_moved', (data) => {
      if (!game.matchId || data.matchId !== game.matchId) return;
      const move = data.move;
      const who = game.players.find((p) => p.color === data.movedBy);
      const whoName = who ? who.user.username : COLOR_NAMES[data.movedBy];

      game.validMoves = [];
      game.previewMove = null;
      renderPreview(null);

      const seqAtMove = syncedTurnSeq;
      animatePieceHop(move.color, move.pieceId, move.path, () => {
        if (!game.matchId || game.state?.phase === 'FINISHED') return;
        if (syncedTurnSeq === seqAtMove) {
          game.state = data.state;
          game.players = data.players || game.players;
          game.turnDeadline = data.turnDeadline || null;
        }

        if (data.captured) {
          playKickSfx();
          spawnKickFx(move.toPosition);
          showBoardBanner(`⚡ ${whoName} đá quân ${COLOR_NAMES[data.captured.color]} về chuồng!`, 2200);
          addLog(data.movedBy, `⚡ ${whoName} đá quân ${COLOR_NAMES[data.captured.color]} về chuồng!`);
        } else if (move.type === 'ENTER_HOME' || move.type === 'MOVE_HOME') {
          playHomeSfx();
          addLog(data.movedBy, `${whoName} đưa quân lên bậc ${move.toHomeStep} trong chuồng!`);
        } else if (move.type === 'DEPLOY') {
          addLog(data.movedBy, `${whoName} xuất chuồng 1 quân ngựa.`);
        }

        if (data.extraTurn) {
          showBoardBanner(`🎲 ${whoName} được thưởng thêm 1 lượt tung!`, 1600);
        }

        renderPieces();
        renderPlayersPanel();
        renderTurnAndDice();
        startTurnCountdown();
      });
    });

    socket.on('ludo_turn_changed', (payload) => {
      if (!game.matchId || payload.matchId !== game.matchId) return;
      syncedTurnSeq += 1;
      game.state = payload.state;
      game.players = payload.players || game.players;
      game.validMoves = payload.validMoves || [];
      game.turnDeadline = payload.turnDeadline || null;
      game.rolling = false;

      if (!animatingPieceKey) renderPieces();
      renderPlayersPanel();
      renderTurnAndDice();
      startTurnCountdown();
    });

    socket.on('ludo_player_status', ({ matchId, color, online } = {}) => {
      if (!game.matchId || matchId !== game.matchId) return;
      const p = game.players.find((item) => item.color === color);
      if (p) {
        p.online = Boolean(online);
        renderPlayersPanel();
      }
    });

    socket.on('ludo_match_over', (payload) => {
      if (!game.matchId || payload.matchId !== game.matchId) return;
      clearInterval(turnTimerId);
      clearReconnectInfo();
      animatingPieceKey = null;
      game.previewMove = null;
      renderPreview(null);
      game.state = payload.state;
      game.players = payload.players || game.players;
      game.validMoves = [];
      game.turnDeadline = null;
      renderPieces();
      renderPlayersPanel();
      renderTurnAndDice();
      renderWinOverlay(payload);

      if (payload.myStats && cfg.onStatsUpdated) {
        cfg.onStatsUpdated(payload.myStats);
      }
      refreshLeaderboard();
    });
  }

  // ---------------- Bind UI Events ----------------
  function bindControls() {
    // AI player count selector (2, 3, 4)
    $$('#ludo-ai-counts .ludo-count-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        aiPlayerCount = Number(btn.dataset.count) || 4;
        $$('#ludo-ai-counts .ludo-count-btn').forEach((b) =>
          b.classList.toggle('active', Number(b.dataset.count) === aiPlayerCount)
        );
      });
    });

    // Queue player count selector (2, 3, 4)
    $$('#ludo-queue-counts .ludo-count-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        queuePlayerCount = Number(btn.dataset.count) || 2;
        $$('#ludo-queue-counts .ludo-count-btn').forEach((b) =>
          b.classList.toggle('active', Number(b.dataset.count) === queuePlayerCount)
        );
      });
    });

    const btnPlayAi = $('#ludo-btn-play-ai');
    if (btnPlayAi) {
      btnPlayAi.addEventListener('click', () => {
        const s = requireSocket();
        if (s) s.emit('ludo_play_ai', { playerCount: aiPlayerCount });
      });
    }

    const btnCreateRoom = $('#ludo-btn-create-room');
    if (btnCreateRoom) {
      btnCreateRoom.addEventListener('click', () => {
        const s = requireSocket();
        if (s) s.emit('ludo_create_room');
      });
    }

    const btnQueue = $('#ludo-btn-queue');
    if (btnQueue) {
      btnQueue.addEventListener('click', () => {
        const s = requireSocket();
        if (s) s.emit('ludo_join_queue', { playerCount: queuePlayerCount });
      });
    }

    const btnCancelQueue = $('#ludo-btn-cancel-queue');
    if (btnCancelQueue) {
      btnCancelQueue.addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('ludo_leave_queue');
        clearInterval(queueTimerId);
        view = 'lobby';
        syncViewVisibility();
      });
    }

    const joinForm = $('#ludo-join-form');
    if (joinForm) {
      joinForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const codeEl = $('#ludo-code-input');
        const code = codeEl ? codeEl.value.trim().toUpperCase() : '';
        if (!code) {
          if (cfg.toast) cfg.toast('Vui lòng nhập mã phòng gồm 5 ký tự.');
          return;
        }
        const s = requireSocket();
        if (s) s.emit('ludo_join_room', { code });
      });
    }

    // Room buttons
    const copyCode = () => {
      const code = game.room && game.room.code;
      if (!code) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(
          () => cfg.toast && cfg.toast(`Đã sao chép mã phòng Cờ Cá Ngựa: ${code}`),
          () => cfg.toast && cfg.toast(`Mã phòng Cờ Cá Ngựa: ${code}`)
        );
      } else if (cfg.toast) {
        cfg.toast(`Mã phòng Cờ Cá Ngựa: ${code}`);
      }
    };
    if ($('#ludo-room-code')) $('#ludo-room-code').addEventListener('click', copyCode);
    if ($('#ludo-btn-copy-code')) $('#ludo-btn-copy-code').addEventListener('click', copyCode);

    if ($('#ludo-btn-leave-room')) {
      $('#ludo-btn-leave-room').addEventListener('click', () => {
        const s = cfg.getSocket ? cfg.getSocket() : null;
        if (s) s.emit('ludo_leave_room');
        game.room = null;
        view = 'lobby';
        syncViewVisibility();
      });
    }

    if ($('#ludo-btn-start-room')) {
      $('#ludo-btn-start-room').addEventListener('click', () => {
        const s = requireSocket();
        if (s) s.emit('ludo_start_room');
      });
    }

    // In-match controls
    if ($('#ludo-btn-roll')) $('#ludo-btn-roll').addEventListener('click', sendRoll);
    if ($('#ludo-die')) $('#ludo-die').addEventListener('click', sendRoll);

    if ($('#ludo-btn-sound')) {
      $('#ludo-btn-sound').addEventListener('click', () => {
        soundEnabled = !soundEnabled;
        localStorage.setItem(STORAGE_SOUND, soundEnabled ? 'on' : 'off');
        renderTurnAndDice();
        if (soundEnabled) playHopSfx();
      });
    }

    if ($('#ludo-btn-leave-match')) {
      $('#ludo-btn-leave-match').addEventListener('click', () => {
        if (!game.matchId) {
          view = 'lobby';
          syncViewVisibility();
          return;
        }
        if (game.state && game.state.phase === 'FINISHED') {
          game.matchId = null;
          view = 'lobby';
          syncViewVisibility();
          return;
        }
        const doLeave = () => {
          const s = cfg.getSocket ? cfg.getSocket() : null;
          if (s && game.matchId) s.emit('ludo_leave_match', { matchId: game.matchId });
          clearInterval(turnTimerId);
          clearReconnectInfo();
          game.matchId = null;
          view = 'lobby';
          syncViewVisibility();
        };
        if (cfg.confirmSurrender) {
          cfg.confirmSurrender({
            title: 'Rời ván Cờ Cá Ngựa?',
            desc: 'Nếu thoát giữa trận, bạn sẽ bị tính 1 trận thua (Bot sẽ tiếp quản ghế của bạn trong phòng 3–4 người).',
            confirmLabel: 'Rời trận',
            onConfirm: doLeave,
          });
        } else {
          doLeave();
        }
      });
    }

    if ($('#ludo-btn-win-again')) {
      $('#ludo-btn-win-again').addEventListener('click', () => {
        const ov = $('#ludo-win-overlay');
        if (ov) ov.hidden = true;
        if (game.isSoloVsBot) {
          const s = requireSocket();
          if (s) s.emit('ludo_play_ai', { playerCount: game.players.length || aiPlayerCount });
        } else {
          game.matchId = null;
          view = 'lobby';
          syncViewVisibility();
        }
      });
    }

    if ($('#ludo-btn-win-lobby')) {
      $('#ludo-btn-win-lobby').addEventListener('click', () => {
        const ov = $('#ludo-win-overlay');
        if (ov) ov.hidden = true;
        game.matchId = null;
        view = 'lobby';
        syncViewVisibility();
      });
    }

    if ($('#ludo-btn-refresh-lb')) {
      $('#ludo-btn-refresh-lb').addEventListener('click', refreshLeaderboard);
    }

    // Keyboard shortcuts on desktop: Space/Enter to roll, 1-4 to pick movable horse, Esc to clear preview
    document.addEventListener('keydown', (e) => {
      if (!cfg.isActiveScreen || !cfg.isActiveScreen()) return;
      if (view !== 'match') return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        sendRoll();
      } else if (e.key === 'Escape' && game.previewMove) {
        game.previewMove = null;
        renderPreview(null);
      } else if (['1', '2', '3', '4'].includes(e.key)) {
        if (game.state && game.state.phase === 'MOVE' && game.state.currentColor === game.myColor) {
          const idx = Number(e.key) - 1;
          const mv = game.validMoves[idx];
          if (mv) {
            e.preventDefault();
            sendMove(mv.pieceId);
          }
        }
      }
    });

    // Clear touch preview if tapping empty board area
    const svgElNode = $('#ludo-svg');
    if (svgElNode) {
      svgElNode.addEventListener('click', () => {
        if (game.previewMove) {
          game.previewMove = null;
          renderPreview(null);
        }
      });
    }

    // Unlock audio on first touch
    const unlockOnce = () => {
      ensureAudio();
      document.removeEventListener('pointerdown', unlockOnce);
      document.removeEventListener('touchstart', unlockOnce);
    };
    document.addEventListener('pointerdown', unlockOnce, { passive: true });
    document.addEventListener('touchstart', unlockOnce, { passive: true });
  }

  // ---------------- Lifecycle ----------------
  function init(options = {}) {
    cfg = { ...cfg, ...options };
    if (initialized) return;
    initialized = true;
    buildBoardSvg();
    bindControls();
    syncViewVisibility();
    updateMyRecordHeader();
    refreshLeaderboard();
  }

  function onEnter() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (s) {
      bindSocket(s);
      // Attempt automatic reconnect if user refreshed page mid-match
      const saved = loadReconnectInfo();
      if (saved && saved.matchId && saved.token && view !== 'match' && s.connected) {
        s.emit('ludo_reconnect', { matchId: saved.matchId, reconnectToken: saved.token });
      }
    }
    updateMyRecordHeader();
    refreshLeaderboard();
    syncViewVisibility();
  }

  function onLeave() {
    const s = cfg.getSocket ? cfg.getSocket() : null;
    if (view === 'room' && s) {
      s.emit('ludo_leave_room');
      game.room = null;
      view = 'lobby';
    } else if (view === 'searching' && s) {
      s.emit('ludo_leave_queue');
      clearInterval(queueTimerId);
      view = 'lobby';
    }
  }

  function isInActiveMatch() {
    return view === 'match' && Boolean(game.matchId) && game.state && game.state.phase !== 'FINISHED';
  }

  function hasPendingReconnect() {
    const saved = loadReconnectInfo();
    return Boolean(saved && saved.matchId && saved.token);
  }

  window.DrakenLudo = {
    init,
    onEnter,
    onLeave,
    bindSocket,
    updateMyRecordHeader,
    refreshLeaderboard,
    isInActiveMatch,
    hasPendingReconnect,
    clearReconnect: clearReconnectInfo,
  };
})();
