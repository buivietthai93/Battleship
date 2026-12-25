// Sculpted Pseudo-3D Royal Medieval Staunton Chess Pieces (12 pieces: 6 types x 2 colors).
// Drawn with consistent top-left warm candlelight shading, metallic gold/bronze collars,
// upright 3D pedestal bases, and preloaded as cached images for crisp rendering with zero flicker.
(() => {
  const PIECE_CODES = [
    'wP', 'wR', 'wN', 'wB', 'wQ', 'wK',
    'bP', 'bR', 'bN', 'bB', 'bQ', 'bK',
  ];

  function buildPalette(isWhite, uid) {
    if (isWhite) {
      return {
        defs: `
          <linearGradient id="${uid}-body" x1="12%" y1="6%" x2="88%" y2="94%">
            <stop offset="0%" stop-color="#FFFDF7"/>
            <stop offset="28%" stop-color="#F6E8CC"/>
            <stop offset="68%" stop-color="#D4B788"/>
            <stop offset="100%" stop-color="#9A7848"/>
          </linearGradient>
          <radialGradient id="${uid}-orb" cx="34%" cy="28%" r="68%">
            <stop offset="0%" stop-color="#FFFFFF"/>
            <stop offset="42%" stop-color="#F4E4C3"/>
            <stop offset="82%" stop-color="#C6A571"/>
            <stop offset="100%" stop-color="#8B693B"/>
          </radialGradient>
          <linearGradient id="${uid}-gold" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#FCE7A2"/>
            <stop offset="45%" stop-color="#D5AD50"/>
            <stop offset="100%" stop-color="#8A651D"/>
          </linearGradient>
          <linearGradient id="${uid}-base" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#B99663"/>
            <stop offset="28%" stop-color="#FFF6E2"/>
            <stop offset="62%" stop-color="#D7B98A"/>
            <stop offset="100%" stop-color="#7B5B30"/>
          </linearGradient>
        `,
        stroke: '#3A2512',
        rim: 'rgba(255, 253, 245, 0.85)',
        trim: `url(#${uid}-gold)`,
        body: `url(#${uid}-body)`,
        orb: `url(#${uid}-orb)`,
        base: `url(#${uid}-base)`,
        accentStroke: '#6B4B19',
      };
    }

    return {
      defs: `
        <linearGradient id="${uid}-body" x1="14%" y1="6%" x2="88%" y2="94%">
          <stop offset="0%" stop-color="#6B5F58"/>
          <stop offset="26%" stop-color="#3E3530"/>
          <stop offset="64%" stop-color="#1E1815"/>
          <stop offset="100%" stop-color="#0C0908"/>
        </linearGradient>
        <radialGradient id="${uid}-orb" cx="32%" cy="26%" r="68%">
          <stop offset="0%" stop-color="#7D7068"/>
          <stop offset="35%" stop-color="#3F3530"/>
          <stop offset="76%" stop-color="#1A1412"/>
          <stop offset="100%" stop-color="#090706"/>
        </radialGradient>
        <linearGradient id="${uid}-gold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#F2D07D"/>
          <stop offset="48%" stop-color="#BA8E36"/>
          <stop offset="100%" stop-color="#634510"/>
        </linearGradient>
        <linearGradient id="${uid}-base" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#1B1513"/>
          <stop offset="28%" stop-color="#5B4F48"/>
          <stop offset="62%" stop-color="#261F1C"/>
          <stop offset="100%" stop-color="#090706"/>
        </linearGradient>
      `,
      stroke: '#080504',
      rim: 'rgba(241, 212, 131, 0.55)',
      trim: `url(#${uid}-gold)`,
      body: `url(#${uid}-body)`,
      orb: `url(#${uid}-orb)`,
      base: `url(#${uid}-base)`,
      accentStroke: '#C9A24B',
    };
  }

  function pedestalSvg(p, yTop = 76) {
    return `
      <!-- 3D turned royal pedestal base -->
      <ellipse cx="40" cy="91" rx="26" ry="7.2" fill="${p.base}" stroke="${p.stroke}" stroke-width="2.1"/>
      <path d="M16 ${yTop + 8} C16 ${yTop + 14}, 64 ${yTop + 14}, 64 ${yTop + 8} L66 89 C66 95, 14 95, 14 89 Z"
            fill="${p.base}" stroke="${p.stroke}" stroke-width="2" stroke-linejoin="round"/>
      <ellipse cx="40" cy="${yTop + 8}" rx="23.5" ry="5.6" fill="${p.body}" stroke="${p.stroke}" stroke-width="1.8"/>
      <ellipse cx="40" cy="${yTop + 3}" rx="19.5" ry="4.5" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.5"/>
      <path d="M21 88.5 C28 91.5, 42 91.8, 52 90.2" fill="none" stroke="${p.rim}" stroke-width="1.3" stroke-linecap="round" opacity="0.55"/>
    `;
  }

  function buildPieceSvg(code) {
    const isWhite = code[0] === 'w';
    const type = code[1];
    const uid = `dg3d_${code}`;
    const p = buildPalette(isWhite, uid);
    let shape = '';

    if (type === 'P') {
      shape = `
        ${pedestalSvg(p, 76)}
        <!-- Tapered pawn column -->
        <path d="M27 78 C29 66, 32 58, 33 49 L47 49 C48 58, 51 66, 53 78 C46 81.5, 34 81.5, 27 78 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <!-- Gold collar -->
        <ellipse cx="40" cy="49" rx="12.5" ry="3.8" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.6"/>
        <!-- Sculpted spherical head -->
        <circle cx="40" cy="35" r="12.8" fill="${p.orb}" stroke="${p.stroke}" stroke-width="2.2"/>
        <!-- Specular highlight -->
        <ellipse cx="35.5" cy="30.5" rx="4.2" ry="2.8" transform="rotate(-24 35.5 30.5)" fill="${p.rim}" opacity="0.62"/>
      `;
    } else if (type === 'R') {
      shape = `
        ${pedestalSvg(p, 76)}
        <!-- Fluted fortress tower -->
        <path d="M24 78 L27 36 L53 36 L56 78 C47 81.5, 33 81.5, 24 78 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M34 40 L33 76 M46 40 L47 76" stroke="${p.stroke}" stroke-width="1.2" opacity="0.35"/>
        <!-- Gold corbel ring -->
        <path d="M21 34 L25 40 L55 40 L59 34 Z" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.8" stroke-linejoin="round"/>
        <!-- Crenelated turret crown -->
        <path d="M19 34 L19 18 L27.5 18 L27.5 25 L35.5 25 L35.5 18 L44.5 18 L44.5 25 L52.5 25 L52.5 18 L61 18 L61 34 C51 36.8, 29 36.8, 19 34 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M23 32.5 C32 34.5, 48 34.5, 57 32.5" fill="none" stroke="${p.rim}" stroke-width="1.4" opacity="0.55"/>
      `;
    } else if (type === 'N') {
      shape = `
        ${pedestalSvg(p, 76)}
        <!-- Sculpted warhorse neck & head -->
        <path d="M23 78 C23 64, 29 56, 33 48 C27 49, 20 53, 17 50 C14 47, 15 41, 19 37 C23 32, 27 25, 31 20 L31 12 L38 17 C43 16, 51 19, 55 26 C60 35, 61 52, 57 78 C48 81.5, 32 81.5, 23 78 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <!-- Armored royal mane crest in antique gold -->
        <path d="M40 17 C49 20, 56 30, 57 46 C57.8 57, 56 68, 53 76 L48 75 C51 64, 51 44, 46 31 C44 25, 41 21, 37 19 Z"
              fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.5" stroke-linejoin="round"/>
        <!-- Bridle & eye -->
        <path d="M22 46 C27 44, 34 40, 39 34" fill="none" stroke="${p.accentStroke}" stroke-width="1.8" stroke-linecap="round"/>
        <circle cx="31.5" cy="29.5" r="2.2" fill="${p.accentStroke}" stroke="${p.stroke}" stroke-width="0.9"/>
        <ellipse cx="20.5" cy="44" rx="1.6" ry="1.1" fill="${p.stroke}"/>
        <path d="M26 32 C29 26, 33 22, 37 21" fill="none" stroke="${p.rim}" stroke-width="1.5" stroke-linecap="round" opacity="0.55"/>
      `;
    } else if (type === 'B') {
      shape = `
        ${pedestalSvg(p, 76)}
        <!-- Tall bishop column -->
        <path d="M25 78 C27 65, 31 56, 32 46 L48 46 C49 56, 53 65, 55 78 C46 81.5, 34 81.5, 25 78 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <!-- Gold collar -->
        <ellipse cx="40" cy="46.5" rx="13.5" ry="4" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.6"/>
        <!-- Mitre headpiece -->
        <path d="M26.5 42 C25.5 29, 31 20, 40 14.5 C49 20, 54.5 29, 53.5 42 C46 46, 34 46, 26.5 42 Z"
              fill="${p.orb}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <!-- Classic mitre diagonal slit & royal cross -->
        <path d="M43 22 L51 31" stroke="${p.stroke}" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M40 24 V35 M35.5 29.5 H44.5" stroke="${p.accentStroke}" stroke-width="2.1" stroke-linecap="round"/>
        <!-- Finial orb -->
        <circle cx="40" cy="11.5" r="4.2" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.7"/>
      `;
    } else if (type === 'Q') {
      shape = `
        ${pedestalSvg(p, 76)}
        <!-- Regal sculpted waist -->
        <path d="M23 78 C26 62, 30 52, 30 39 L50 39 C50 52, 54 62, 57 78 C47 81.5, 33 81.5, 23 78 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <!-- Gold band -->
        <ellipse cx="40" cy="40" rx="15" ry="4.2" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.6"/>
        <!-- 5-point royal coronet -->
        <path d="M22 38 L15 19 L28 29 L33 14 L40 27 L47 14 L52 29 L65 19 L58 38 C49 41.5, 31 41.5, 22 38 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.1" stroke-linejoin="round"/>
        <!-- Crown jewels -->
        <circle cx="15" cy="17.5" r="3.2" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.4"/>
        <circle cx="33" cy="12.5" r="3.4" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.4"/>
        <circle cx="40" cy="10.2" r="3.8" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.5"/>
        <circle cx="47" cy="12.5" r="3.4" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.4"/>
        <circle cx="65" cy="17.5" r="3.2" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.4"/>
        <!-- Crimson royal gem at center -->
        <ellipse cx="40" cy="34.5" rx="3.4" ry="4.2" fill="#8E1B2E" stroke="${p.accentStroke}" stroke-width="1.3"/>
      `;
    } else if (type === 'K') {
      shape = `
        ${pedestalSvg(p, 76)}
        <!-- Tall sovereign body -->
        <path d="M22 78 C25 62, 29 52, 29 38 L51 38 C51 52, 55 62, 58 78 C47 81.5, 33 81.5, 22 78 Z"
              fill="${p.body}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <!-- Gold collar -->
        <ellipse cx="40" cy="39" rx="16" ry="4.4" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.7"/>
        <!-- Imperial arched crown -->
        <path d="M23 37 C17 26, 22 17, 32 19 C35 19.6, 38 22, 40 25 C42 22, 45 19.6, 48 19 C58 17, 63 26, 57 37 C48 40.5, 32 40.5, 23 37 Z"
              fill="${p.orb}" stroke="${p.stroke}" stroke-width="2.2" stroke-linejoin="round"/>
        <!-- Central gold crown rib -->
        <path d="M36 38 L37.5 19 L42.5 19 L44 38 Z" fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.4"/>
        <!-- Sovereign Cross on top -->
        <path d="M37.4 19 V12.5 H31.5 V8 H37.4 V3.5 H42.6 V8 H48.5 V12.5 H42.6 V19 Z"
              fill="${p.trim}" stroke="${p.stroke}" stroke-width="1.7" stroke-linejoin="round"/>
      `;
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 100" width="80" height="100">${p.defs ? `<defs>${p.defs}</defs>` : ''}${shape}</svg>`;
  }

  const svgCache = {};
  const dataUrlCache = {};
  const imgCache = {};
  let preloadPromise = null;

  for (const code of PIECE_CODES) {
    const svg = buildPieceSvg(code);
    svgCache[code] = svg;
    dataUrlCache[code] = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  function preload(onProgress) {
    if (preloadPromise) return preloadPromise;
    let loaded = 0;
    const total = PIECE_CODES.length;

    preloadPromise = Promise.all(
      PIECE_CODES.map(
        (code) =>
          new Promise((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => {
              imgCache[code] = img;
              loaded++;
              if (onProgress) onProgress(loaded, total);
              resolve(img);
            };
            img.onerror = () => {
              loaded++;
              if (onProgress) onProgress(loaded, total);
              resolve(null);
            };
            img.src = dataUrlCache[code];
          })
      )
    );
    return preloadPromise;
  }

  window.CHESS_ASSETS = {
    PIECE_CODES,
    getSvg: (code) => svgCache[code] || '',
    getDataUrl: (code) => dataUrlCache[code] || '',
    getImage: (code) => imgCache[code] || null,
    preload,
  };
})();
