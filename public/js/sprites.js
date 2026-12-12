'use strict';

/*
 * RoyaltyLord - sprites du jeu.
 *
 * Toutes les images viennent d'internet — aucune texture dessinée par code :
 *  - tuiles de sol + sprites du monde (bâtiments, arbres, rochers,
 *    personnages, feu de bataille) : pack **Kenney « Medieval RTS »**
 *    (kenney.nl, licence CC0). Fichiers PNG téléchargés puis embarqués
 *    en data URI dans js/assets.js (tuiles rééchantillonnées en 16x16,
 *    sprites rognés de leur padding transparent).
 *  - icônes d'interface : **Twemoji** (CC-BY 4.0), SVG vectoriels servis
 *    localement depuis assets/twemoji/ avec repli sur le CDN jsdelivr.
 *  - drapeaux des royaumes : « Flag objective » de **game-icons.net**
 *    (CC-BY 3.0), SVG servi localement puis teint à la couleur de
 *    chaque royaume (teinte = composite « source-in »).
 *  - sons : pack « 80 CC0 RPG SFX » de **rubberduck** (OpenGameArt.org,
 *    CC0), embarqués en data URI dans js/sounds.js et joués par js/snd.js.
 *
 * Chaque sprite image est un objet { img, w, h, src } : img est l'Image
 * décodée, w/h sa taille en unités monde (1 tuile = 16), src l'URL pour
 * les <img> de l'interface. RLSPR.ready devient résolu quand tous les
 * assets (ou leurs absences) sont réglés.
 */
(function () {

  /* Assets Kenney téléchargés (data URI) — chargés avant ce script. */
  const A = window.RLASSETS || { tiles: {}, sprites: {} };

  const SPR = {
    tiles: {},          // tiles[type] = [variantes] (canvas 16x16)
    water: [],          // 2 frames (eau côtière)
    objects: {},        // tree, pine, rock
    buildings: {},      // castle, farm, lumber, quarry, house, barracks
    icons: {},          // food, wood, stone, gold, pop, sword, crown, skull
    peopleSet: null,    // villager / soldier / king
    battle: null,
    crownLogo: null
  };

  // ---------------------------------------------------------------- outils

  /* Base des assets servis en fichiers (dérivée de l'URL de ce script :
   * .../public/js/sprites.js -> .../public/assets/ côté GitHub Pages,
   * .../js/sprites.js -> .../assets/ côté serveur Node). */
  const ASSET_BASE = (function () {
    const s = (typeof document !== 'undefined' && document.currentScript
      && document.currentScript.src) || '';
    return s.replace(/js\/sprites\.js.*$/, 'assets/');
  })();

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

  function loadImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  /* Variante assombrie d'une tuile téléchargée (teinte posée sur
   * l'asset, composite « source-atop ») : eau profonde. */
  function darkenTile(img, alpha) {
    if (!img) return null;
    const { c, g } = mkCanvas(img.width, img.height);
    g.imageSmoothingEnabled = true;
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(13, 38, 78, ' + alpha + ')';
    g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-over';
    return c;
  }

  /* Tuile Kenney redimensionnée en canvas 16x16 (TILE) avec lissage :
   * le renderer la dessine telle quelle, comme avant. */
  function tile16(img) {
    if (!img) return null;
    const { c, g } = mkCanvas(16, 16);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, 16, 16);
    return c;
  }

  // ------------------------------------------------- sprites monde (Kenney)

  /* Tailles en unités monde (TILE = 16), calées sur les proportions du
   * contenu rogné de chaque asset Kenney. */
  const SIZES = {
    tree: [12, 29], pine: [14, 26], rock: [18, 16],
    farm: [18, 18], lumber: [20, 13], quarry: [18, 16],
    house: [15, 20], barracks: [17, 16], castle: [40, 25],
    villager: [9, 13], soldier: [10, 15], king: [11, 16],
    battle: [13, 30],
  };

  function assetSprite(key) {
    const src = A.sprites[key];
    if (!src) return Promise.resolve(null);
    const size = SIZES[key] || [18, 18];
    return loadImage(src).then((img) => {
      if (!img) {
        console.warn('Asset Kenney illisible : ' + key);
        return null;
      }
      return { img, w: size[0], h: size[1], src, key };
    });
  }

  // ------------------------------------------------- icônes Twemoji locales

  /* Codepoints Twemoji par clé d'icône (interface uniquement). */
  const TWEMOJI_CP = {
    food: '1f35e', wood: '1fab5', stone: '1faa8', gold: '1fa99',
    pop: '1f465', sword: '2694', crown: '1f451', skull: '2620',
    fire: '1f525', star: '2b50', sound: '1f50a', mute: '1f507',
    scroll: '1f4dc',
  };

  /* Repli CDN si le fichier local est absent (SVG vectoriels). */
  const CDN_CHAIN = [
    (cp) => 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/' + cp + '.svg',
    (cp) => 'https://cdn.jsdelivr.net/gh/twitter/twemoji@v14.0.2/assets/svg/' + cp + '.svg',
  ];

  function iconSprite(key, w, h) {
    const cp = TWEMOJI_CP[key];
    if (!cp) return Promise.resolve(null);
    /* sources essayées dans l'ordre : fichier local puis replis CDN */
    const sources = [
      ASSET_BASE + 'twemoji/' + cp + '.svg',
      CDN_CHAIN[0](cp),
      CDN_CHAIN[1](cp),
    ];
    return new Promise((resolve) => {
      let i = 0;
      const tryNext = () => {
        if (i >= sources.length) {
          console.warn('Icône Twemoji introuvable : ' + key);
          resolve(null);
          return;
        }
        const url = sources[i++];
        loadImage(url).then((img) => {
          if (img) resolve({ img, w, h, src: url, key });
          else tryNext();
        });
      };
      tryNext();
    });
  }

  // ------------------------------------------------- drapeaux (game-icons)

  /* « Flag objective » (game-icons.net, CC-BY 3.0) : SVG blanc sur
   * transparent, teint par royaume. */
  let flagShape = null;
  const flagCache = new Map();

  function flag(color) {
    if (!flagShape) return null;
    if (flagCache.has(color)) return flagCache.get(color);
    /* canvas 10x10 : le renderer dessine ce canvas à sa taille native */
    const { c, g } = mkCanvas(10, 10);
    g.imageSmoothingEnabled = true;
    g.drawImage(flagShape, 0, 0, 10, 10);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, 10, 10);
    g.globalCompositeOperation = 'source-over';
    flagCache.set(color, c);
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
    const jobs = [];

    // tuiles Kenney (pré-redimensionnées en canvas 16x16 pour le renderer)
    const loadTile = (key) => (A.tiles[key] ? loadImage(A.tiles[key]) : Promise.resolve(null));
    // eau côtière (2 frames) + eau profonde = mêmes tuiles assombries
    jobs.push(Promise.all([loadTile('water1'), loadTile('water2')]).then(([a, b]) => {
      if (a) { SPR.water[0] = tile16(a); SPR.tiles[0][0] = tile16(darkenTile(a, 0.34)); }
      if (b) { SPR.water[1] = tile16(b); SPR.tiles[0][1] = tile16(darkenTile(b, 0.34)); }
    }));
    SPR.tiles[0] = [];
    const pair = (type, k1, k2, k3) => {
      jobs.push(Promise.all([loadTile(k1), loadTile(k2), k3 ? loadTile(k3) : Promise.resolve(null)])
        .then(([a, b, c]) => {
          if (a) SPR.tiles[type][0] = tile16(a);
          if (b) SPR.tiles[type][1] = tile16(b);
          if (c) SPR.tiles[type][2] = tile16(c);
        }));
    };
    SPR.tiles[2] = [];
    pair(2, 'sand1', 'sand2');
    SPR.tiles[3] = [];
    pair(3, 'grass1', 'grass2');
    SPR.tiles[4] = [];
    pair(4, 'forest1', 'forest2', 'forest3');
    SPR.tiles[5] = [];
    pair(5, 'dirt1', 'dirt2');

    // drapeau générique (teinté par couleur de royaume)
    jobs.push(new Promise((resolve) => {
      let i = -1;
      const urls = [ASSET_BASE + 'flag-objective.svg',
        'https://cdn.jsdelivr.net/gh/game-icons/icons/master/delapouite/flag-objective.svg'];
      const tryNext = () => {
        i++;
        if (i >= urls.length) { resolve(null); return; }
        loadImage(urls[i]).then((img) => {
          if (img) { flagShape = img; resolve(img); }
          else tryNext();
        });
      };
      tryNext();
    }));

    const reg = (slot, key) => {
      jobs.push(assetSprite(key).then((spr) => { if (spr) slot[key] = spr; }));
    };
    for (const key of ['tree', 'pine', 'rock']) reg(SPR.objects, key);
    for (const key of ['farm', 'lumber', 'quarry', 'house', 'barracks', 'castle']) reg(SPR.buildings, key);
    for (const key of ['food', 'wood', 'stone', 'gold', 'pop', 'sword', 'crown', 'skull',
      'fire', 'star', 'sound', 'mute', 'scroll']) {
      jobs.push(iconSprite(key, 18, 18).then((spr) => { if (spr) SPR.icons[key] = spr; }));
    }
    jobs.push(assetSprite('battle').then((spr) => { if (spr) SPR.battle = spr; }));
    // logo couronne de l'écran titre + sprites des personnages
    jobs.push(iconSprite('crown', 64, 64).then((spr) => { if (spr) SPR.crownLogo = spr.img; }));
    for (const key of ['villager', 'soldier', 'king']) {
      jobs.push(assetSprite(key).then((spr) => { if (spr) SPR._sprites[key] = spr; }));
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
    mkCanvas
  };
  window.RLSPR = RLSPR;
})();
