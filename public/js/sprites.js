'use strict';

/*
 * RoyaltyLord - sprites du jeu.
 * - sol (tuiles, eau, écume) : pixel art généré par code ;
 * - bâtiments, arbres, personnages, icônes, effets : assets **Twemoji**
 *   (CC-BY 4.0) chargés en SVG vectoriel depuis le CDN jsdelivr (comme
 *   les polices Google déjà utilisées par le jeu), avec repli sur une
 *   seconde source et silence gracieux si aucune n'est joignable.
 * Chaque sprite image est un objet { img, w, h, src } : img est l'Image
 * décodée, w/h sa taille en unités monde (1 tuile = 16), src l'URL pour
 * les <img> de l'interface. RLSPR.ready devient résolu quand tous les
 * assets (ou leurs absences) sont réglés.
 */
(function () {

  const SPR = {
    tiles: {},          // tiles[type] = [variantes]
    water: [],          // 2 frames
    objects: {},        // tree, pine, rock
    buildings: {},      // castle, farm, lumber, quarry, house, barracks
    icons: {},          // food, wood, stone, gold, pop, sword, crown, skull...
    peopleSet: null,    // villager / soldier / king
    battle: null,
    crownLogo: null
  };

  // ---------------------------------------------------------------- outils

  function mkCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    return { c, g };
  }

  function mulberry32(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  function rect(g, x, y, w, h, col) {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  }

  function px(g, x, y, col, w, h) {
    g.fillStyle = col;
    g.fillRect(x, y, w || 1, h || 1);
  }

  /* Éclaircit/assombrit une couleur hex (#rrggbb). */
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + Math.round(255 * amt)));
    const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + Math.round(255 * amt)));
    const b = Math.max(0, Math.min(255, (n & 255) + Math.round(255 * amt)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  // ---------------------------------------------------------------- tuiles

  function tileGrass(seed, flowers) {
    const { c, g } = mkCanvas(16, 16);
    rect(g, 0, 0, 16, 16, '#58a14e');
    const r = mulberry32(seed);
    for (let i = 0; i < 26; i++) {
      px(g, (r() * 16) | 0, (r() * 16) | 0, i % 2 ? '#4a8f43' : '#63ab55');
    }
    for (let i = 0; i < 5; i++) {
      const gx = 1 + ((r() * 13) | 0);
      const gy = 2 + ((r() * 12) | 0);
      px(g, gx, gy, '#4a8f43', 1, 2);
      px(g, gx + 1, gy + 1, '#6dbb60');
    }
    if (flowers) {
      const cols = ['#f2e7b6', '#e88fb0', '#f6f2e0'];
      const spots = [[3, 4], [11, 3], [6, 11]];
      for (const [fx, fy] of spots) {
        px(g, fx, fy, cols[(r() * 3) | 0], 2, 1);
        px(g, fx, fy - 1, '#e6c84a');
      }
    }
    return c;
  }

  function tileForest(seed) {
    const { c, g } = mkCanvas(16, 16);
    rect(g, 0, 0, 16, 16, '#3e7d3a');
    const r = mulberry32(seed);
    for (let i = 0; i < 30; i++) {
      px(g, (r() * 16) | 0, (r() * 16) | 0, i % 2 ? '#356b31' : '#4a8f43');
    }
    for (let i = 0; i < 6; i++) {
      const gx = 1 + ((r() * 13) | 0);
      const gy = 2 + ((r() * 12) | 0);
      px(g, gx, gy, '#356b31', 1, 2);
      px(g, gx + 1, gy, '#4a8f43');
    }
    return c;
  }

  function tileWater(frame, deep) {
    const { c, g } = mkCanvas(16, 16);
    rect(g, 0, 0, 16, 16, deep ? '#1e4f8f' : '#3f78c8');
    const r = mulberry32(77 + frame * 131 + (deep ? 999 : 0));
    for (let i = 0; i < 14; i++) {
      px(g, (r() * 16) | 0, (r() * 16) | 0, deep ? '#2a63a8' : '#4e8bd6');
    }
    const rows = [2, 6, 11, 14];
    for (let i = 0; i < rows.length; i++) {
      const y = rows[i];
      const wx = (i * 5 + frame * 3) % 16;
      for (let k = 0; k < 4; k++) {
        px(g, (wx + k) % 16, y, deep ? '#2f74b8' : '#6fa3d8');
      }
    }
    if (!deep && frame === 1) {
      px(g, 4, 8, '#c8e4f5', 2, 1);
      px(g, 12, 3, '#c8e4f5');
    }
    return c;
  }

  function tileSand(seed) {
    const { c, g } = mkCanvas(16, 16);
    rect(g, 0, 0, 16, 16, '#dcc37f');
    const r = mulberry32(seed);
    for (let i = 0; i < 20; i++) {
      px(g, (r() * 16) | 0, (r() * 16) | 0, '#c9ae66');
    }
    for (let y = 3; y < 16; y += 5) {
      for (let k = 0; k < 5; k++) px(g, 1 + ((r() * 14) | 0), y, '#d2b872');
    }
    return c;
  }

  function tileDirt(seed) {
    const { c, g } = mkCanvas(16, 16);
    rect(g, 0, 0, 16, 16, '#c4a163');
    const r = mulberry32(seed);
    for (let i = 0; i < 18; i++) {
      px(g, (r() * 16) | 0, (r() * 16) | 0, '#b08a50');
    }
    for (let i = 0; i < 7; i++) {
      px(g, (r() * 15) | 0, (r() * 15) | 0, '#d1b47c', 2, 1);
    }
    px(g, 5, 9, '#d9a545', 1, 2);
    px(g, 6, 10, '#b98a2e');
    return c;
  }

  // ------------------------------------------------------- sprites Twemoji

  /* Codepoints Twemoji par clé de sprite. */
  const TWEMOJI_CP = {
    castle: '1f3f0', farm: '1f33e', lumber: '1fa93', quarry: '26cf',
    house: '1f3e1', barracks: '1f6e1',
    tree: '1f333', pine: '1f332', rock: '1faa8',
    villager: '1f9d1-200d-1f33e', soldier: '1f482', king: '1f934',
    food: '1f35e', wood: '1fab5', stone: '1faa8', gold: '1fa99',
    pop: '1f465', sword: '2694', crown: '1f451', battle: '1f4a5',
    skull: '2620',
  };

  /* Sources CDN essayées dans l'ordre (SVG vectoriels, qualité parfaite
   * à tous les niveaux de zoom). */
  const CDN_CHAIN = [
    (cp) => 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/' + cp + '.svg',
    (cp) => 'https://cdn.jsdelivr.net/gh/twitter/twemoji@v14.0.2/assets/svg/' + cp + '.svg',
  ];

  /* Tailles en unités monde (TILE = 16). */
  const SIZES = {
    tree: [21, 23], pine: [20, 24], rock: [18, 15],
    farm: [18, 20], lumber: [18, 18], quarry: [18, 18],
    house: [18, 18], barracks: [18, 20], castle: [34, 35],
    villager: [12, 13], soldier: [13, 15], king: [14, 16],
    battle: [16, 16],
  };

  /* Charge un asset SVG avec repli de source ; résout null si tout
   * échoue (le jeu reste jouable, les dessins manquants sont ignorés). */
  function makeSprite(key, w, h) {
    const cp = TWEMOJI_CP[key];
    if (!cp) return Promise.resolve(null);
    return new Promise((resolve) => {
      let i = 0;
      const tryNext = () => {
        if (i >= CDN_CHAIN.length) {
          console.warn('Asset Twemoji introuvable : ' + key);
          resolve(null);
          return;
        }
        const url = CDN_CHAIN[i++](cp);
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve({ img, w, h, src: url, key });
        img.onerror = tryNext;
        img.src = url;
      };
      tryNext();
    });
  }

  // ---------------------------------------------------------------- drapeaux (par couleur de royaume)

  function flag(color) {
    if (SPR.flagByColor.has(color)) return SPR.flagByColor.get(color);
    const { c, g } = mkCanvas(6, 10);
    rect(g, 2, 0, 1, 10, '#54381f');
    rect(g, 3, 0, 3, 4, color);
    rect(g, 3, 3, 3, 1, shade(color, -0.35));
    px(g, 3, 0, '#ffffff');
    SPR.flagByColor.set(color, c);
    return c;
  }

  /* Personnages : même sprite pour tous les royaumes, la couleur du
   * royaume est dessinée sous la forme d'un anneau par le renderer.
   * API historique : chaque entrée est un tableau de 2 frames (le
   * renderer alterne [0]/[1] pour l'animation de marche). */
  function people() {
    if (!SPR.peopleSet) {
      const one = (key) => SPR._sprites[key] || null;
      const pair = (key) => { const s = one(key); return s ? [s, s] : null; };
      SPR.peopleSet = {
        villager: pair('villager'),
        soldier: pair('soldier'),
        king: pair('king'),
      };
    }
    return SPR.peopleSet;
  }

  // ---------------------------------------------------------------- chargement

  function build() {
    // sol procédural (inchangé)
    SPR.tiles[0] = [tileWater(0, true), tileWater(1, true)];
    SPR.water = [tileWater(0, false), tileWater(1, false)];
    SPR.tiles[2] = [tileSand(11), tileSand(12)];
    SPR.tiles[3] = [tileGrass(21, false), tileGrass(22, true), tileGrass(23, false)];
    SPR.tiles[4] = [tileForest(31), tileForest(32)];
    SPR.tiles[5] = [tileDirt(41), tileDirt(42)];
    SPR.flagByColor = new Map();

    const jobs = [];
    const reg = (slot, key) => {
      const size = SIZES[key] || [18, 18];
      jobs.push(
        makeSprite(key, size[0], size[1]).then((spr) => { if (spr) slot[key] = spr; })
      );
    };

    for (const key of ['tree', 'pine', 'rock']) reg(SPR.objects, key);
    for (const key of ['farm', 'lumber', 'quarry', 'house', 'barracks', 'castle']) reg(SPR.buildings, key);
    for (const key of ['food', 'wood', 'stone', 'gold', 'pop', 'sword', 'crown', 'skull']) {
      jobs.push(makeSprite(key, 18, 18).then((spr) => { if (spr) SPR.icons[key] = spr; }));
    }
    jobs.push(makeSprite('battle', SIZES.battle[0], SIZES.battle[1])
      .then((spr) => { if (spr) SPR.battle = spr; }));
    // logo couronne de l'écran titre + sprites des personnages
    jobs.push(makeSprite('crown', 64, 64).then((spr) => { if (spr) SPR.crownLogo = spr.img; }));
    for (const key of ['villager', 'soldier', 'king']) {
      const size = SIZES[key];
      jobs.push(makeSprite(key, size[0], size[1]).then((spr) => { if (spr) SPR._sprites[key] = spr; }));
    }

    SPR.ready = Promise.all(jobs).then(() => {
      people();   // construit peopleSet maintenant que les sprites existent
      RLSPR.ready = SPR.ready;
      return true;
    });
    return SPR.ready;
  }

  SPR._sprites = {};

  const RLSPR = {
    build,
    ready: null,
    sprites: SPR,
    flag,
    people,
    mulberry32,
    mkCanvas,
    shade
  };
  window.RLSPR = RLSPR;
})();
