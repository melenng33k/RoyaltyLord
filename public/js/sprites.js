'use strict';

/*
 * RoyaltyLord - génération de tout le pixel art du jeu par code,
 * sans aucune image externe. 16 px = 1 tuile. Palette inspirée
 * des jeux de ferme pixel art : verts chauds, eau vive, terre ocre.
 */
(function () {

  const SPR = {
    tiles: {},          // tiles[type] = [variantes]
    water: [],          // 2 frames
    objects: {},        // tree, pine, rock (2 frames pour les arbres)
    buildings: {},      // castle, farm, lumber, quarry, house, barracks
    flagByColor: new Map(),
    peopleByColor: new Map(),   // color -> { villager:[A,B], soldier:[A,B], king:[A,B] }
    battle: [],
    icons: {},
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

  /* Dessine un sprite depuis des lignes de caractères (auto-complétées). */
  function fromMap(rows, pal) {
    const w = Math.max.apply(null, rows.map(r => r.length));
    const h = rows.length;
    const { c, g } = mkCanvas(w, h);
    for (let y = 0; y < h; y++) {
      const row = rows[y];
      for (let x = 0; x < row.length; x++) {
        const col = pal[row[x]];
        if (col) px(g, x, y, col);
      }
    }
    return c;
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

  // ---------------------------------------------------------------- objets naturels

  const TREE_PAL = { o: '#274024', g: '#3e7d3a', G: '#57a63d', L: '#6fbf4e', t: '#6b4a2b', T: '#54381f' };
  const OAK_A = [
    '.....ooooo......',
    '...oogggggoo....',
    '..ogggggggggo...',
    '.oggGgGggGgggo..',
    '.ogGgggggggGgo..',
    'ogGggggGggggGgo.',
    'oggGggggggggggo.',
    'oggGgggggggggdo.',
    'ogGggggGgggggdo.',
    'ogggggggggggddo.',
    '.oggGggggggdgo..',
    '.dggggggggggdo..',
    '..dgggggggddo...',
    '...dddgggdddo...',
    '.....dTttd......',
    '......tTtt......',
    '......tTtt......',
    '.....ttTttt.....'
  ];
  const OAK_B = [
    '.....ooooo......',
    '...oogggggoo....',
    '..ogggggggggo...',
    '.ogGgGggGgggo...',
    '.ogggggggggGgo..',
    'oggggGgggGGGgo..',
    'oggGggggggggggo.',
    'oggGgggggggggdo.',
    'ogGggggGggggdo..',
    'oggggggggggddo..',
    '.oggGggggggggo..',
    '.dggggggggggdo..',
    '..dgggggggddo...',
    '...dddgggdddo...',
    '.....dTttd......',
    '......tTtt......',
    '......tTtt......',
    '.....ttTttt.....'
  ];
  const PINE_A = [
    '.......oo.......',
    '......oggo......',
    '.....ogGgo......',
    '....ogGgGgo.....',
    '....ogggGgo.....',
    '...ogGgggGgo....',
    '...ogggggggo....',
    '..ogGgggGgGgo...',
    '..ogggggggggo...',
    '.ogGgggggGgGgo..',
    '.ogggggggggggo..',
    '.ogGgggGgggGgo..',
    'ogggggggggggggo.',
    'ogGgggggggGgggo.',
    'oggggggggggggggo',
    '.....oTtto......',
    '.....oTtto......',
    '....oTtTTto.....'
  ];
  const PINE_B = [
    '.......oo.......',
    '......oggo......',
    '.....ogGgo......',
    '....ogGgGgo.....',
    '....ogggGgo.....',
    '...ogGgggGgo....',
    '...ogggggggo....',
    '..ogGgggGgGgo...',
    '..ogggggggggo...',
    '.ogGgggggGgGgo..',
    '.ogggggggggggo..',
    '.ogGgggGgggGgo..',
    'ogggggggggggggo.',
    'ogGgggggggGgggo.',
    'oggggggggggggggo',
    '.....oTtto......',
    '.....oTtto......',
    '....oTtTTto.....'
  ];
  const ROCK_MAP = [
    '................',
    '................',
    '.....ooooo......',
    '....oSSSSSo.....',
    '...oSSsSSSSo....',
    '..oSSsSsSSSso...',
    '..oSsSSSSSsso...',
    '.oSSSSsSSSSsdo..',
    '.oSssSSSssssdo..',
    'oSSsssssssssddo.',
    'osssssssssssddo.',
    '.ooooooooooooo..'
  ];
  const ROCK_PAL = { o: '#3a3f4a', S: '#b8bec6', s: '#9aa0a8', d: '#6f7580' };

  function buildObjects() {
    SPR.objects.tree = [fromMap(OAK_A, TREE_PAL), fromMap(OAK_B, TREE_PAL)];
    SPR.objects.pine = [fromMap(PINE_A, TREE_PAL), fromMap(PINE_B, TREE_PAL)];
    SPR.objects.rock = [fromMap(ROCK_MAP, ROCK_PAL)];
  }

  // ---------------------------------------------------------------- bâtiments

  function buildBuildings() {
    // Ferme : champ de blé + clôture + petite cabane
    let { c, g } = mkCanvas(16, 20);
    rect(g, 0, 0, 16, 16, '#58a14e');
    const r = mulberry32(42);
    for (let i = 0; i < 12; i++) px(g, (r() * 16) | 0, (r() * 16) | 0, '#4a8f43');
    // clôture
    for (let x = 0; x < 16; x += 5) rect(g, x, 2, 1, 4, '#8a5a33');
    rect(g, 0, 3, 16, 1, '#8a5a33');
    // terre labourée
    rect(g, 1, 7, 14, 12, '#8a6a3f');
    rect(g, 1, 7, 14, 1, '#6f5430');
    for (let ry = 0; ry < 4; ry++) {
      const y = 9 + ry * 2;
      for (let x = 2; x < 15; x += 2) {
        px(g, x, y, ry % 2 ? '#e3c86a' : '#cfae4a', 1, 2);
        px(g, x + 1, y + 1, '#7fae44');
      }
    }
    // petite cabane
    rect(g, 10, 3, 5, 7, '#3a2c1a');
    rect(g, 11, 4, 3, 5, '#a5713d');
    rect(g, 12, 6, 1, 2, '#54381f');
    rect(g, 10, 2, 5, 1, '#8a3e34');
    SPR.buildings.farm = c;

    // Maison : mur torchis + poutres + toit rouge
    const housePal = {
      o: '#3a2c1a', r: '#a34a3f', R: '#c26053', t: '#8a6a44',
      w: '#e8d9b0', k: '#4a6a9c', D: '#6b4a2b', d: '#e8c84a'
    };
    SPR.buildings.house = fromMap([
      '.....oooooo.....',
      '....orRRRRro....',
      '...orRRRRRRro...',
      '..orRRRRRRRRro..',
      '.orRRRRRRRRRRro.',
      'orRRRRRRRRRRRRro',
      'otttttttttttttto',
      '.owtwkwwwwkwtwwo',
      '.owtwkwwwwkwtwwo',
      '.owtwwwwwwwwtwwo',
      '.owtwwwwwwwwtwwo',
      '.owtwwwDDwwwtwwo',
      '.owtwwwDDwwwtwwo',
      '.owtwwwDDdwwtwwo',
      '.owtwwwDDwwwtwwo',
      '.owwwwwwwwwwwwwo',
      '..oooooooooooo..'
    ], housePal);

    // Scierie (camp de bûcheron) : cabane en rondins + pile de rondins
    const lumberPal = { o: '#3a2c1a', l: '#8a5a33', L: '#a5713d', d: '#6b4426', r: '#5a4632', s: '#caa26a', h: '#a06a3a' };
    SPR.buildings.lumber = fromMap([
      '....oooooo......',
      '...ollllllo.....',
      '..olLLLLLllo....',
      '.ollllllllllo...',
      '.oddddddddddo...',
      '.olllloollllo...',
      '.olllLhAllllo...',
      '.olllLhAllllo...',
      '.olllloollllo...',
      '.ollllllllllo...',
      '..oddddddddo....',
      '.....ss..oLlo...',
      '........oLLlo...',
      '........oLllo...',
      '.......oddddo...'
    ], lumberPal);

    // Carrière : fosse de pierre + blocs taillés + pioche
    const quarryPal = { o: '#3a3f4a', S: '#b8bec6', s: '#9aa0a8', d: '#6f7580', w: '#a5713d', t: '#6b4a2b' };
    SPR.buildings.quarry = fromMap([
      '................',
      '..oSSo..........',
      '.oSSSSo.oSSo....',
      'oSSSSSSoSSSSo...',
      'oSsosssosssSo...',
      'ossssssssssSso..',
      'osssdsssdsssso..',
      'osssssssssssso..',
      'ossssossssssdo..',
      'osdssssssssdo...',
      '.odddddddddo....',
      '......wt.oSSo...',
      '......wt........',
      '.....ttt........'
    ], quarryPal);

    // Caserne : mur de pierre + toit ardoise + bannière
    let bc = mkCanvas(16, 22);
    rect(bc.g, 0, 8, 16, 14, '#9aa0a8');
    for (let y = 10; y < 22; y += 3) rect(bc.g, 0, y, 16, 1, '#7e848c');
    rect(bc.g, 0, 8, 16, 1, '#b8bec6');
    for (let y = 0; y <= 7; y++) {
      const half = Math.min(8.5, 1 + y * 1.1);
      const lo = Math.round(7.5 - half);
      const hi = Math.round(7.5 + half);
      for (let xx = Math.max(0, lo); xx <= Math.min(15, hi); xx++) {
        px(bc.g, xx, y, y % 3 === 2 ? '#464650' : '#5a5a68');
        if (y <= 1) px(bc.g, xx, y, '#6e6e7c');
      }
    }
    rect(bc.g, 5, 14, 6, 8, '#3a2c1a');
    rect(bc.g, 5, 14, 3, 8, '#8a5a33');
    rect(bc.g, 8, 14, 2, 8, '#a5713d');
    px(bc.g, 7, 17, '#e8c84a');
    px(bc.g, 8, 17, '#e8c84a');
    rect(bc.g, 2, 10, 2, 3, '#464650');
    rect(bc.g, 11, 10, 3, 4, '#c23b2e');
    px(bc.g, 12, 11, '#e8c84a');
    SPR.buildings.barracks = bc.c;

    // Donjon : grande forteresse procédurale 32x40
    const kcc = mkCanvas(32, 40);
    const k = kcc.g;
    const S = '#9aa0a8', SL = '#b8bec6', SD = '#7e848c', O = '#3a3f4a';
    function outline(x, y, w2, h2, fill) {
      rect(k, x, y, w2, h2, O);
      rect(k, x + 1, y + 1, w2 - 2, h2 - 2, fill);
    }
    outline(1, 10, 7, 29, S);
    outline(24, 10, 7, 29, S);
    for (let i = 0; i < 7; i += 3) {
      rect(k, 1 + i, 7, 2, 3, S);
      rect(k, 24 + i, 7, 2, 3, S);
    }
    rect(k, 2, 8, 5, 2, SL);
    rect(k, 25, 8, 5, 2, SL);
    outline(8, 16, 16, 23, S);
    for (let i = 0; i < 4; i++) rect(k, 9 + i * 4, 13, 3, 3, S);
    for (let y = 18; y < 38; y += 4) rect(k, 9, y, 14, 1, SD);
    for (let y = 12; y < 38; y += 4) {
      rect(k, 2, y, 5, 1, SD);
      rect(k, 25, y, 5, 1, SD);
    }
    rect(k, 13, 32, 6, 7, '#3a2c1a');
    rect(k, 14, 33, 4, 6, '#6b4a2b');
    rect(k, 15, 34, 2, 5, '#54381f');
    rect(k, 11, 22, 2, 4, '#23233a');
    rect(k, 19, 22, 2, 4, '#23233a');
    rect(k, 3, 18, 2, 4, '#23233a');
    rect(k, 27, 18, 2, 4, '#23233a');
    rect(k, 3, 28, 2, 4, '#23233a');
    rect(k, 27, 28, 2, 4, '#23233a');
    rect(k, 11, 18, 10, 2, SL);
    SPR.buildings.castle = kcc.c;
  }

  // ---------------------------------------------------------------- drapeaux & personnes (par couleur de royaume)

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

  function people(color) {
    if (SPR.peopleByColor.has(color)) return SPR.peopleByColor.get(color);
    const dark = shade(color, -0.35);
    const vPal = { o: '#2b2320', f: '#f0c8a0', k: '#2b2320', c: color, C: dark, s: '#f0c8a0', p: '#5a4632' };
    const sPal = { o: '#23232e', h: '#c3cad2', f: '#f0c8a0', a: '#7d8791', c: color, C: dark, s: '#dfe5ec', t: '#6b4a2b', p: '#5a4632' };
    const kPal = { o: '#2b2320', y: '#e8c84a', f: '#f0c8a0', k: '#2b2320', b: '#e8e4da', c: color, C: dark, p: '#5a4632' };
    const set = {
      villager: [
        fromMap([
          '..oooo..',
          '.offffo.',
          '.ofkfkfo',
          '.offffo.',
          '..occo..',
          '.sccccs.',
          '.sccCcs.',
          '..occo..',
          '..oCCo..',
          '..p..p..',
          '..p..p..'
        ], vPal),
        fromMap([
          '..oooo..',
          '.offffo.',
          '.ofkfkfo',
          '.offffo.',
          '..occo..',
          '.sccccs.',
          '.sccCcs.',
          '..occo..',
          '..oCCo..',
          '.p....p.',
          '.p....p.'
        ], vPal)
      ],
      soldier: [
        fromMap([
          '..ooooo...',
          '.ohhhhho..',
          '.ohfhfho.s',
          '.ohhhhho.s',
          '.sacccca.s',
          '..accca..t',
          '..ccCcc...',
          '..ocCco...',
          '..oCCo....',
          '..p..p....',
          '..p..p....'
        ], sPal),
        fromMap([
          '..ooooo..s',
          '.ohhhhho.s',
          '.ohfhfho.s',
          '.ohhhhho.t',
          '.sacccca..',
          '..accca...',
          '..ccCcc...',
          '..ocCco...',
          '..oCCo....',
          '.p....p...',
          '.p....p...'
        ], sPal)
      ],
      king: [
        fromMap([
          '.y.yy.y...',
          '.yyyyyyyy.',
          '.offffffo.',
          '.ofkffkfo.',
          '.offffffo.',
          '.obbbbbbo.',
          '..ooccoo..',
          '.occcccco.',
          '.ocCCCCco.',
          '.occcccco.',
          '..ocCco...',
          '..p..p....',
          '..p..p....'
        ], kPal),
        fromMap([
          '.y.yy.y...',
          '.yyyyyyyy.',
          '.offffffo.',
          '.ofkffkfo.',
          '.offffffo.',
          '.obbbbbbo.',
          '..ooccoo..',
          '.occcccco.',
          '.ocCCCCco.',
          '.occcccco.',
          '..ocCco...',
          '.p....p...',
          '.p....p...'
        ], kPal)
      ]
    };
    SPR.peopleByColor.set(color, set);
    return set;
  }

  // ---------------------------------------------------------------- combat

  function buildBattle() {
    const pal = { s: '#dfe5ec', t: '#e8c84a', o: '#23232e' };
    SPR.battle = [
      fromMap([
        'o.........s..o',
        '.os.......s..o.',
        '..os.....so....',
        '...os...so.....',
        '....osso.......',
        '.....os........',
        '....osso.......',
        '...os..so......',
        '..os....so.....',
        '.os......so....',
        'to........sot..',
        'tt.........ott.'
      ], pal),
      fromMap([
        '..........s..o',
        '.........s...o.',
        '........so.....',
        '.......so......',
        '......sso......',
        '.....oss.......',
        '......sso......',
        '.......so......',
        '........so.....',
        '.........so....',
        '........sot....',
        '.........ott...'
      ], pal)
    ];
  }

  // ---------------------------------------------------------------- icônes

  function buildIcons() {
    const food = [
      '...oo....',
      '..oggo...',
      '.orrrro..',
      'orRrrrro.',
      'orrrrrro.',
      'orrrrrro.',
      '.orrrro..',
      '..oRro...',
      '...ow....',
      '....ww...'
    ];
    const wood = [
      '........',
      '.tttttt.',
      'tTtttttt',
      'tTtttttt',
      'tTtttttt',
      '.tttttt.',
      '..tttt..',
      '........'
    ];
    const stone = [
      '........',
      '..ssss..',
      '.sSSsss.',
      'sssssssd',
      'sssssssd',
      '.sddssd.',
      '........',
      '........'
    ];
    const gold = [
      '..oooo..',
      '.oyyyyo.',
      'oyYYyyyo',
      'oyYyyyyo',
      'oyyyyyyo',
      '.oyyyyo.',
      '..oooo..',
      '........'
    ];
    const pop = [
      '..oooo..',
      '.offffo.',
      '.ofkfkfo',
      '.offffo.',
      '..occo..',
      '.occcco.',
      '..occo..',
      '..p..p..'
    ];
    const sword = [
      '.......s.',
      '......ss.',
      '.....ss..',
      '.t..ss...',
      '..tss....',
      '...tt....',
      '..t.t....',
      '.tt......'
    ];
    const crown = [
      '..o..o..',
      '.oyoyyo.',
      '.oyyyyyo',
      'oyyyyyyyo',
      'oyryryryo',
      'oyyyyyyyo',
      '.oooooo.',
      '........'
    ];
    const pals = {
      food: { o: '#2b2320', g: '#57a63d', r: '#d8434e', R: '#f26d76', w: '#f6f2e0' },
      wood: { t: '#8a5a33', T: '#caa26a' },
      stone: { s: '#9aa0a8', S: '#b8bec6', d: '#6f7580' },
      gold: { o: '#8f7a26', y: '#e8c84a', Y: '#f6df8a' },
      pop: { o: '#2b2320', f: '#f0c8a0', k: '#2b2320', c: '#3c78e2', p: '#5a4632' },
      sword: { s: '#dfe5ec', t: '#e8c84a' },
      crown: { o: '#2b2320', y: '#e8c84a', r: '#c23b2e' }
    };
    SPR.icons.food = fromMap(food, pals.food);
    SPR.icons.wood = fromMap(wood, pals.wood);
    SPR.icons.stone = fromMap(stone, pals.stone);
    SPR.icons.gold = fromMap(gold, pals.gold);
    SPR.icons.pop = fromMap(pop, pals.pop);
    SPR.icons.sword = fromMap(sword, pals.sword);
    SPR.icons.crown = fromMap(crown, pals.crown);

    // logo couronne pour l'écran titre
    const { c, g } = mkCanvas(48, 32);
    rect(g, 8, 18, 32, 10, '#e8c84a');
    rect(g, 8, 18, 32, 2, '#f6df8a');
    rect(g, 8, 26, 32, 2, '#c9a02e');
    rect(g, 8, 10, 6, 8, '#e8c84a');
    rect(g, 21, 6, 6, 12, '#e8c84a');
    rect(g, 34, 10, 6, 8, '#e8c84a');
    rect(g, 8, 10, 2, 8, '#f6df8a');
    rect(g, 21, 6, 2, 12, '#f6df8a');
    rect(g, 34, 10, 2, 8, '#f6df8a');
    rect(g, 14, 20, 4, 4, '#c23b2e');
    rect(g, 30, 20, 4, 4, '#4a6a9c');
    rect(g, 22, 21, 4, 4, '#57a63d');
    rect(g, 8, 28, 32, 2, '#c9a02e');
    SPR.crownLogo = c;
  }

  // ---------------------------------------------------------------- init

  function build() {
    SPR.tiles[0] = [tileWater(0, true), tileWater(1, true)];
    SPR.water = [tileWater(0, false), tileWater(1, false)];
    SPR.tiles[2] = [tileSand(11), tileSand(12)];
    SPR.tiles[3] = [tileGrass(21, false), tileGrass(22, true), tileGrass(23, false)];
    SPR.tiles[4] = [tileForest(31), tileForest(32)];
    SPR.tiles[5] = [tileDirt(41), tileDirt(42)];
    buildObjects();
    buildBuildings();
    buildBattle();
    buildIcons();
  }

  const RLSPR = {
    build,
    sprites: SPR,
    flag,
    people,
    mulberry32,
    fromMap,
    mkCanvas,
    shade
  };
  window.RLSPR = RLSPR;
})();
