'use strict';

// ============================================================================
// Pure Vietnamese Cờ Cá Ngựa (Ludo) Engine (No UI, Network, or DB dependencies)
// - 4 colors (clockwise): 0=Đỏ, 1=Vàng, 2=Xanh lá, 3=Xanh dương
// - 56-square circular main track (0..55, 14 squares per quadrant)
//   Start squares: [0, 14, 28, 42]
//   Gate squares (stepsMoved=55): [55, 13, 27, 41]
// - 6-step Home Column per color (1..6, 6 is innermost/highest)
// - Win: first player to place all 4 horses on home steps {3, 4, 5, 6}
// ============================================================================

const TRACK_LEN = 56;
const HOME_MAX_STEP = 6;
const PIECES_PER_PLAYER = 4;

const COLORS = [0, 1, 2, 3];
const COLOR_KEYS = ['red', 'yellow', 'green', 'blue'];
const COLOR_NAMES_VI = ['Đỏ', 'Vàng', 'Xanh lá', 'Xanh dương'];

const START_POS = [0, 14, 28, 42];
const GATE_POS = [55, 13, 27, 41];
const BONUS_DICE = new Set([1, 6]);
const WIN_HOME_STEPS = [3, 4, 5, 6];

function createRng(seed = 1) {
  let state = (Number(seed) || 1) >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function defaultColorsForCount(playerCount) {
  const n = Number(playerCount);
  if (n === 2) return [0, 2]; // Opposite corners: Đỏ vs Xanh lá
  if (n === 3) return [0, 1, 2];
  return [0, 1, 2, 3];
}

function createInitialState(activeColors = [0, 1, 2, 3], firstColor = null) {
  const cleanColors = Array.from(
    new Set(activeColors.map(Number).filter((c) => Number.isInteger(c) && c >= 0 && c <= 3))
  ).sort((a, b) => a - b);

  if (cleanColors.length < 2) {
    throw new Error('Cờ Cá Ngựa cần ít nhất 2 người chơi.');
  }

  const pieces = [];
  for (const color of cleanColors) {
    for (let id = 0; id < PIECES_PER_PLAYER; id++) {
      pieces.push({
        color,
        id,
        state: 'STABLE', // 'STABLE' | 'TRACK' | 'HOME'
        position: null, // 0..55 when state === 'TRACK'
        stepsMoved: 0, // 0..55 when state === 'TRACK'
        homeStep: null, // 1..6 when state === 'HOME'
      });
    }
  }

  let turnIndex = 0;
  if (firstColor !== null && firstColor !== undefined) {
    const idx = cleanColors.indexOf(Number(firstColor));
    if (idx !== -1) turnIndex = idx;
  }

  return {
    activeColors: cleanColors,
    pieces,
    turnIndex,
    currentColor: cleanColors[turnIndex],
    phase: 'ROLL', // 'ROLL' | 'MOVE' | 'FINISHED'
    lastDice: null,
    bonusStreak: 0, // consecutive 1/6 rolls in current turn (3rd forfeits turn)
    winner: null,
    turnCount: 0,
    stats: {
      kicksByColor: { 0: 0, 1: 0, 2: 0, 3: 0 },
      kickedByColor: { 0: 0, 1: 0, 2: 0, 3: 0 },
    },
  };
}

function cloneState(state) {
  return {
    activeColors: state.activeColors.slice(),
    pieces: state.pieces.map((p) => ({ ...p })),
    turnIndex: state.turnIndex,
    currentColor: state.currentColor,
    phase: state.phase,
    lastDice: state.lastDice,
    bonusStreak: state.bonusStreak,
    winner: state.winner,
    turnCount: state.turnCount,
    stats: {
      kicksByColor: { ...state.stats.kicksByColor },
      kickedByColor: { ...state.stats.kickedByColor },
    },
  };
}

function buildOccupancy(state) {
  const track = new Array(TRACK_LEN).fill(null);
  const home = [
    new Array(HOME_MAX_STEP + 1).fill(null),
    new Array(HOME_MAX_STEP + 1).fill(null),
    new Array(HOME_MAX_STEP + 1).fill(null),
    new Array(HOME_MAX_STEP + 1).fill(null),
  ];

  for (const p of state.pieces) {
    if (p.state === 'TRACK' && p.position !== null) {
      track[p.position] = p;
    } else if (p.state === 'HOME' && p.homeStep !== null) {
      home[p.color][p.homeStep] = p;
    }
  }

  return { track, home };
}

function getValidMoves(state, color, dice) {
  const d = Number(dice);
  if (!Number.isInteger(d) || d < 1 || d > 6) return [];
  if (state.winner !== null) return [];

  const { track, home } = buildOccupancy(state);
  const moves = [];
  const ownPieces = state.pieces.filter((p) => p.color === color);
  const startPos = START_POS[color];

  for (const p of ownPieces) {
    // Case 1: STABLE -> deploy on 1 or 6
    if (p.state === 'STABLE') {
      if (!BONUS_DICE.has(d)) continue;
      const occupant = track[startPos];
      if (occupant && occupant.color === color) continue; // Own piece blocks start

      moves.push({
        pieceId: p.id,
        color,
        type: 'DEPLOY',
        fromState: 'STABLE',
        fromPosition: null,
        fromHomeStep: null,
        toState: 'TRACK',
        toPosition: startPos,
        toStepsMoved: 0,
        toHomeStep: null,
        captured: occupant ? { color: occupant.color, pieceId: occupant.id, stepsMoved: occupant.stepsMoved } : null,
        path: [{ state: 'TRACK', position: startPos }],
      });
      continue;
    }

    // Case 2: TRACK -> advance on track or turn into home column
    if (p.state === 'TRACK') {
      const nextSteps = p.stepsMoved + d;

      if (nextSteps <= TRACK_LEN - 1) {
        // Check intermediate track squares for blocking (cannot jump over ANY piece)
        let blocked = false;
        const path = [];
        for (let step = 1; step < d; step++) {
          const midPos = (p.position + step) % TRACK_LEN;
          if (track[midPos] !== null) {
            blocked = true;
            break;
          }
          path.push({ state: 'TRACK', position: midPos });
        }
        if (blocked) continue;

        const destPos = (p.position + d) % TRACK_LEN;
        const occupant = track[destPos];
        if (occupant && occupant.color === color) continue; // Cannot land on own piece

        path.push({ state: 'TRACK', position: destPos });
        moves.push({
          pieceId: p.id,
          color,
          type: 'MOVE_TRACK',
          fromState: 'TRACK',
          fromPosition: p.position,
          fromHomeStep: null,
          toState: 'TRACK',
          toPosition: destPos,
          toStepsMoved: nextSteps,
          toHomeStep: null,
          captured: occupant ? { color: occupant.color, pieceId: occupant.id, stepsMoved: occupant.stepsMoved } : null,
          path,
        });
      } else {
        // Enter Home Column: targetStep = (stepsMoved + dice) - 55
        const targetStep = nextSteps - (TRACK_LEN - 1);
        if (targetStep < 1 || targetStep > HOME_MAX_STEP) continue; // Overshoots step 6

        // Check blocking on remaining main track squares up to and including gate (stepsMoved+1 .. 55)
        let blocked = false;
        const path = [];
        for (let s = p.stepsMoved + 1; s <= TRACK_LEN - 1; s++) {
          const midPos = (startPos + s) % TRACK_LEN;
          if (track[midPos] !== null) {
            blocked = true;
            break;
          }
          path.push({ state: 'TRACK', position: midPos });
        }
        if (blocked) continue;

        // Check blocking on lower home steps (1 .. targetStep - 1)
        for (let h = 1; h < targetStep; h++) {
          if (home[color][h] !== null) {
            blocked = true;
            break;
          }
          path.push({ state: 'HOME', color, homeStep: h });
        }
        if (blocked) continue;

        // Destination home step must be empty
        if (home[color][targetStep] !== null) continue;

        path.push({ state: 'HOME', color, homeStep: targetStep });
        moves.push({
          pieceId: p.id,
          color,
          type: 'ENTER_HOME',
          fromState: 'TRACK',
          fromPosition: p.position,
          fromHomeStep: null,
          toState: 'HOME',
          toPosition: null,
          toStepsMoved: TRACK_LEN - 1,
          toHomeStep: targetStep,
          captured: null,
          path,
        });
      }
      continue;
    }

    // Case 3: HOME -> climb up home column (1..6) without jumping over own pieces
    if (p.state === 'HOME') {
      const targetStep = p.homeStep + d;
      if (targetStep > HOME_MAX_STEP) continue;

      let blocked = false;
      const path = [];
      for (let h = p.homeStep + 1; h < targetStep; h++) {
        if (home[color][h] !== null) {
          blocked = true;
          break;
        }
        path.push({ state: 'HOME', color, homeStep: h });
      }
      if (blocked) continue;

      if (home[color][targetStep] !== null) continue;

      path.push({ state: 'HOME', color, homeStep: targetStep });
      moves.push({
        pieceId: p.id,
        color,
        type: 'MOVE_HOME',
        fromState: 'HOME',
        fromPosition: null,
        fromHomeStep: p.homeStep,
        toState: 'HOME',
        toPosition: null,
        toStepsMoved: TRACK_LEN - 1,
        toHomeStep: targetStep,
        captured: null,
        path,
      });
    }
  }

  return moves;
}

function hasPlayerWon(state, color) {
  const homeSteps = state.pieces
    .filter((p) => p.color === color && p.state === 'HOME' && p.homeStep !== null)
    .map((p) => p.homeStep)
    .sort((a, b) => a - b);

  if (homeSteps.length !== PIECES_PER_PLAYER) return false;
  for (let i = 0; i < WIN_HOME_STEPS.length; i++) {
    if (homeSteps[i] !== WIN_HOME_STEPS[i]) return false;
  }
  return true;
}

function advanceTurn(state) {
  state.turnIndex = (state.turnIndex + 1) % state.activeColors.length;
  state.currentColor = state.activeColors[state.turnIndex];
  state.bonusStreak = 0;
  state.phase = 'ROLL';
  state.turnCount += 1;
}

function rollDice(state, diceValue) {
  if (state.phase !== 'ROLL' || state.winner !== null) {
    return { ok: false, error: 'Không phải lượt tung xúc xắc.' };
  }
  const d = Number(diceValue);
  if (!Number.isInteger(d) || d < 1 || d > 6) {
    return { ok: false, error: 'Giá trị xúc xắc không hợp lệ.' };
  }

  const next = cloneState(state);
  const color = next.currentColor;
  next.lastDice = d;

  const isBonus = BONUS_DICE.has(d);

  // 3rd consecutive 1 or 6 forfeits turn immediately (anti infinite-loop rule)
  if (isBonus && next.bonusStreak >= 2) {
    advanceTurn(next);
    return {
      ok: true,
      state: next,
      rolledBy: color,
      dice: d,
      validMoves: [],
      tripleBonusForfeit: true,
      turnPassed: true,
    };
  }

  const validMoves = getValidMoves(next, color, d);

  if (validMoves.length === 0) {
    advanceTurn(next);
    return {
      ok: true,
      state: next,
      rolledBy: color,
      dice: d,
      validMoves: [],
      tripleBonusForfeit: false,
      turnPassed: true,
    };
  }

  next.bonusStreak = isBonus ? next.bonusStreak + 1 : 0;
  next.phase = 'MOVE';

  return {
    ok: true,
    state: next,
    rolledBy: color,
    dice: d,
    validMoves,
    tripleBonusForfeit: false,
    turnPassed: false,
  };
}

function applyMove(state, pieceId) {
  if (state.phase !== 'MOVE' || state.winner !== null || state.lastDice === null) {
    return { ok: false, error: 'Không phải giai đoạn chọn quân để đi.' };
  }

  const color = state.currentColor;
  const dice = state.lastDice;
  const validMoves = getValidMoves(state, color, dice);
  const chosen = validMoves.find((m) => m.pieceId === Number(pieceId));

  if (!chosen) {
    return { ok: false, error: 'Nước đi không hợp lệ.' };
  }

  const next = cloneState(state);
  const piece = next.pieces.find((p) => p.color === color && p.id === chosen.pieceId);

  // Handle capture (kick opponent horse back to STABLE)
  let capturedInfo = null;
  if (chosen.captured) {
    const opp = next.pieces.find(
      (p) => p.color === chosen.captured.color && p.id === chosen.captured.pieceId
    );
    if (opp) {
      opp.state = 'STABLE';
      opp.position = null;
      opp.stepsMoved = 0;
      opp.homeStep = null;
      capturedInfo = { ...chosen.captured };
      next.stats.kicksByColor[color] = (next.stats.kicksByColor[color] || 0) + 1;
      next.stats.kickedByColor[opp.color] = (next.stats.kickedByColor[opp.color] || 0) + 1;
    }
  }

  // Apply piece movement
  piece.state = chosen.toState;
  piece.position = chosen.toPosition;
  piece.stepsMoved = chosen.toStepsMoved;
  piece.homeStep = chosen.toHomeStep;

  // Check win condition (4 horses on home steps 3, 4, 5, 6)
  if (hasPlayerWon(next, color)) {
    next.winner = color;
    next.phase = 'FINISHED';
    return {
      ok: true,
      state: next,
      move: chosen,
      captured: capturedInfo,
      extraTurn: false,
      winner: color,
    };
  }

  // Extra turn on 1 or 6
  const extraTurn = BONUS_DICE.has(dice);
  if (extraTurn) {
    next.phase = 'ROLL';
  } else {
    advanceTurn(next);
  }

  return {
    ok: true,
    state: next,
    move: chosen,
    captured: capturedInfo,
    extraTurn,
    winner: null,
  };
}

// ---------------- Smart Bot AI ----------------

function dangerScoreAtTrackPos(state, pos, myColor) {
  // Check how many opponent horses sit 1..6 squares behind `pos` without blockers
  const { track } = buildOccupancy(state);
  let threats = 0;
  for (let dist = 1; dist <= 6; dist++) {
    const behindPos = (pos - dist + TRACK_LEN) % TRACK_LEN;
    const p = track[behindPos];
    if (p !== null) {
      if (p.color !== myColor) {
        // Ensure opponent wouldn't pass their own gate before reaching `pos`
        if (p.stepsMoved + dist <= TRACK_LEN - 1) {
          threats += 7 - dist; // Closer threat = higher danger
        }
      }
      // Since no jumping is allowed, any horse behind blocks further horses behind it
      break;
    }
  }
  return threats;
}

function chooseBotMove(state, playerColor, validMoves) {
  if (!Array.isArray(validMoves) || validMoves.length === 0) return null;
  if (validMoves.length === 1) return validMoves[0];

  const myPieces = state.pieces.filter((p) => p.color === playerColor);

  // Priority 1: Enter HOME or climb to highest possible step in HOME
  const homeMoves = validMoves.filter((m) => m.type === 'MOVE_HOME' || m.type === 'ENTER_HOME');
  if (homeMoves.length > 0) {
    homeMoves.sort((a, b) => {
      // Strongly prefer reaching highest vacant step (6 -> 5 -> 4 -> 3)
      if (b.toHomeStep !== a.toHomeStep) return b.toHomeStep - a.toHomeStep;
      // Prefer entering home over small internal hops when tied
      if (a.type !== b.type) return a.type === 'ENTER_HOME' ? -1 : 1;
      return b.fromHomeStep - a.fromHomeStep;
    });
    return homeMoves[0];
  }

  // Priority 2: Kick opponent horse (prioritize opponent with highest stepsMoved)
  const captureMoves = validMoves.filter((m) => m.captured !== null);
  if (captureMoves.length > 0) {
    captureMoves.sort((a, b) => {
      const stepDiff = (b.captured.stepsMoved || 0) - (a.captured.stepsMoved || 0);
      if (stepDiff !== 0) return stepDiff;
      return (b.toStepsMoved || 0) - (a.toStepsMoved || 0);
    });
    return captureMoves[0];
  }

  // Priority 3: Deploy new horse from STABLE on 1 or 6
  const deployMoves = validMoves.filter((m) => m.type === 'DEPLOY');
  if (deployMoves.length > 0) {
    return deployMoves[0];
  }

  // Priority 4: Escape danger when an opponent is right behind on TRACK
  const scoredTrackMoves = validMoves.map((m) => {
    const piece = myPieces.find((p) => p.id === m.pieceId);
    const curDanger =
      m.fromState === 'TRACK' && m.fromPosition !== null
        ? dangerScoreAtTrackPos(state, m.fromPosition, playerColor)
        : 0;
    const nextDanger =
      m.toState === 'TRACK' && m.toPosition !== null
        ? dangerScoreAtTrackPos(state, m.toPosition, playerColor)
        : 0;
    const dangerReduction = curDanger - nextDanger;
    return { move: m, curDanger, dangerReduction, steps: piece ? piece.stepsMoved : 0 };
  });

  const escapeMoves = scoredTrackMoves.filter((x) => x.curDanger > 0 && x.dangerReduction > 0);
  if (escapeMoves.length > 0) {
    escapeMoves.sort((a, b) => {
      if (b.curDanger !== a.curDanger) return b.curDanger - a.curDanger;
      if (b.dangerReduction !== a.dangerReduction) return b.dangerReduction - a.dangerReduction;
      return b.steps - a.steps;
    });
    return escapeMoves[0].move;
  }

  // Priority 5: Advance the leading horse closest to the home gate
  scoredTrackMoves.sort((a, b) => {
    // Prefer moves that don't step right in front of an opponent if close in lead
    const scoreA = a.steps * 10 - (a.curDanger - a.dangerReduction) * 4;
    const scoreB = b.steps * 10 - (b.curDanger - b.dangerReduction) * 4;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return b.steps - a.steps;
  });
  return scoredTrackMoves[0].move;
}

module.exports = {
  TRACK_LEN,
  HOME_MAX_STEP,
  PIECES_PER_PLAYER,
  COLORS,
  COLOR_KEYS,
  COLOR_NAMES_VI,
  START_POS,
  GATE_POS,
  WIN_HOME_STEPS,
  createRng,
  defaultColorsForCount,
  createInitialState,
  cloneState,
  buildOccupancy,
  getValidMoves,
  hasPlayerWon,
  rollDice,
  applyMove,
  chooseBotMove,
};
