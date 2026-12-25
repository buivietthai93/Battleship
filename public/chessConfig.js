// Centralized visual, pseudo-3D perspective & animation configuration for Royal Medieval Chess.
(() => {
  const SPEED_STORAGE_KEY = 'dg_chess_fx_speed_v1';

  const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function detectLowEndDevice() {
    if (typeof navigator === 'undefined') return false;
    const mem = Number(navigator.deviceMemory) || 8;
    const cores = Number(navigator.hardwareConcurrency) || 8;
    return mem <= 4 || cores <= 4;
  }

  function loadFxSpeed() {
    try {
      const saved = localStorage.getItem(SPEED_STORAGE_KEY);
      if (saved === 'full' || saved === 'fast' || saved === 'off') return saved;
    } catch {}
    return prefersReducedMotion() ? 'off' : 'full';
  }

  function saveFxSpeed(speed) {
    const clean = speed === 'fast' || speed === 'off' ? speed : 'full';
    try {
      localStorage.setItem(SPEED_STORAGE_KEY, clean);
    } catch {}
    return clean;
  }

  const CHESS_CONFIG = {
    theme: {
      woodDark: '#3B2314',
      woodDarkDeep: '#24140B',
      woodLight: '#C89B63',
      woodLightSoft: '#DEC08F',
      gold: '#C9A24B',
      goldBright: '#F1D483',
      goldDim: '#7F6022',
      crimson: '#6E1423',
      crimsonBright: '#A31F34',
      cream: '#F1E4C6',
      hallBg: '#120A07',
      candleGlow: 'rgba(232, 166, 74, 0.18)',
    },

    perspective: {
      desktopTiltDeg: 32,
      mobileTiltDeg: 22,
      pieceCounterTiltDesktopDeg: -27,
      pieceCounterTiltMobileDeg: -19,
      // Progressive depth scaling from farthest row (vr=0) to nearest row (vr=7)
      farScale: 0.88,
      nearScale: 1.07,
    },

    durations: {
      // Base timings in ms (scaled by speed multiplier in Step 3)
      moveMs: 360,
      knightMoveMs: 420,
      castleMs: 430,
      promoteMs: 520,
      captureMs: 920,
      invalidShakeMs: 260,
      checkmateDelayMs: 1000,
    },

    speedMultipliers: {
      full: 1,
      fast: 0.45,
      off: 0,
    },

    particles: {
      maxNormal: 42,
      maxLowEnd: 16,
      isLowEnd: detectLowEndDevice(),
    },

    storage: {
      fxSpeedKey: SPEED_STORAGE_KEY,
    },

    prefersReducedMotion,
    loadFxSpeed,
    saveFxSpeed,
  };

  window.CHESS_CONFIG = CHESS_CONFIG;
})();
