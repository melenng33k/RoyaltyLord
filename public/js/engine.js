'use strict';

/*
 * Moteur de jeu solo — portage fidèle de la logique du serveur
 * (server/world.js + server/game.js) pour jouer directement dans le
 * navigateur, sans aucun serveur : c'est ce qui rend le jeu jouable
 * en ligne sur GitHub Pages.
 *
 * Contenu :
 *   - génération du monde identique au serveur (même graine = même île) ;
 *   - royaumes, économie, population, famine, construction, guerre ;
 *   - trois royaumes rivaux pilotés par une IA (construction,
 *     recrutement, raids) ;
 *   - sauvegarde de la partie dans le navigateur (localStorage) et
 *     reprise via le secret du royaume ;
 *   - « LocalSocket » : la même interface que WebSocket, pour que le
 *     reste du client (net.js, game.js, ui.js) fonctionne sans
 *     modification entre le mode solo et le mode multijoueur.
 *
 * Le protocole des messages (welcome / state / error / join / build /
 * recruit / attack / recolonize) est identique à celui du serveur.
 */
(function () {

  // ---------------------------------------------------------------- constantes
  // Identiques à server/game.js : le solo respecte l'équilibrage officiel.

  const BUILDINGS = {
    castle: {
      name: 'Château', w: 2, h: 2, cost: {}, hp: 500,
      prod: { gold: 0.5 }, popCap: 10,
      desc: 'Cœur du royaume. +0,5 or/s (impôts). +10 habitants.',
    },
    farm: {
      name: 'Ferme', w: 1, h: 1, cost: { wood: 20 }, hp: 120,
      prod: { food: 1.4 },
      desc: '+1,4 nourriture/s (selon la saison).',
    },
    lumber: {
      name: 'Bûcheron', w: 1, h: 1, cost: { wood: 12, food: 10 }, hp: 100,
      prod: { wood: 1.1 }, needsTrees: true,
      desc: '+1,1 bois/s. Production x1,6 près des arbres, x0,5 sinon.',
    },
    quarry: {
      name: 'Carrière', w: 1, h: 1, cost: { wood: 25, food: 12 }, hp: 120,
      prod: { stone: 0.7 }, needsRocks: true,
      desc: '+0,7 pierre/s. Production x1,6 près des rochers, x0,5 sinon.',
    },
    house: {
      name: 'Maison', w: 1, h: 1, cost: { wood: 15, stone: 8 }, hp: 90,
      popCap: 6,
      desc: '+6 capacité de population.',
    },
    barracks: {
      name: 'Caserne', w: 1, h: 1, cost: { wood: 40, stone: 20 }, hp: 180,
      soldierCap: 12,
      desc: 'Permet de recruter jusqu\'à 12 soldats (par caserne).',
    },
  };

  const SOLDIER_COST = { food: 14, gold: 5 };
  const START_RES = { food: 150, wood: 110, stone: 50, gold: 25 };
  const START_RES_WEAK = { food: 80, wood: 55, stone: 25, gold: 10 };
  const START_POP = 6;
  const TERRITORY_RADIUS = 6.5;      // distance max de construction autour du château
  const ARMY_SPEED = 4.4;            // tuiles/s à l'aller (ère de 20 min : guerre nerveuse)
  const ARMY_SPEED_BACK = 5.2;       // tuiles/s au retour
  const BATTLE_SECONDS = 5;          // durée d'une bataille
  const MAX_KINGDOMS = 12;
  const MAX_EVENTS = 25;

  // ------------------------------------------------------------ format de partie
  // « Une ère » : 20 minutes, 4 saisons de 5 minutes. La domination
  // (dernier château debout) gagne aussitôt ; sinon, au terme du
  // chrono, le royaume au score le plus élevé l'emporte (fin de l'ère).

  const GAME_SECONDS = 20 * 60;      // durée totale d'une ère
  const SEASON_LENGTH = 5 * 60;      // durée d'une saison
  const SEASONS = [
    { name: 'Printemps', mult: 1.10, event: '' },
    { name: 'Été', mult: 1.00, event: '' },
    { name: 'Automne', mult: 0.85, event: '' },
    { name: 'Hiver', mult: 0.50, event: '' },
  ];

  const COLORS = [
    '#e2453c', '#3c78e2', '#3cb54a', '#e2a53c', '#9a4fe2', '#3cb5b0',
    '#e23c9a', '#8a9a3c', '#e2693c', '#5a6ae2', '#4a9a2c', '#c23cb5',
  ];

  const SAVE_KEY = 'royaltylord.solo';
  const AI_NAMES = ['Ferbois', 'Hautepierre', 'Landes Noires'];

  // ------------------------------------------------------------ progression
  // Boucles addictives du joueur : missions (objectifs courts récompensés),
  // combo de construction (enchaîner des bâtiments rapporte de l'or) et
  // niveaux d'XP (chaque niveau renforce l'économie). Tout est affiché
  // côté client en icônes/barres : aucun texte superflu côté moteur.

  const COMBO_WINDOW_MS = 12000;    // délai pour enchaîner deux bâtiments
  const COMBO_MAX = 10;             // palier maximum du combo
  const QUEST_COOLDOWN = 4;         // ticks avant la mission suivante
  const QUEST_FIRST = 15;           // ticks avant la première mission
  const QUEST_MAX_TICKS = 120;      // une mission ignorée s'efface (2 min)

  function xpNeed(level) { return 80 + (level - 1) * 70; }

  // ---------------------------------------------------------------- monde
  // Portage de server/world.js : mêmes algorithmes, même île.

  const W = 96;
  const H = 96;

  const TILE = { DEEP: 0, WATER: 1, SAND: 2, GRASS: 3, FOREST: 4, DIRT: 5 };
  const OBJ = { NONE: 0, TREE: 1, PINE: 2, ROCK: 3 };

  function makeNoise(seed) {
    function hash(x, y) {
      let h = (seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      h ^= h >>> 16;
      return (h >>> 0) / 4294967296;
    }
    return function (x, y) {
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = hash(x0, y0);
      const b = hash(x0 + 1, y0);
      const c = hash(x0, y0 + 1);
      const d = hash(x0 + 1, y0 + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
  }

  function fbm(noise, x, y, octaves) {
    let v = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      v += noise(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return v / norm;
  }

  function generateWorld(seed) {
    seed = (seed >>> 0) || 1;
    const tiles = new Uint8Array(W * H);
    const objGrid = new Uint8Array(W * H);
    const objects = [];

    const elevN = makeNoise(seed);
    const moistN = makeNoise((seed ^ 0x9e3779b9) >>> 0);
    const rand = makeNoise((seed ^ 0x51ed270b) >>> 0);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const nx = x / W;
        const ny = y / H;
        let e = fbm(elevN, nx * 4.2, ny * 4.2, 4);
        const dx = nx - 0.5;
        const dy = ny - 0.5;
        const d = Math.sqrt(dx * dx + dy * dy) * 2;
        // île : le relief descend vers les bords de la carte
        e = e * 0.7 + 0.3 - Math.pow(Math.max(0, d - 0.35), 1.6) * 1.15;
        const m = fbm(moistN, nx * 5.3 + 7.7, ny * 5.3 + 3.1, 3);
        let t;
        if (e < 0.30) t = TILE.DEEP;
        else if (e < 0.40) t = TILE.WATER;
        else if (e < 0.44) t = TILE.SAND;
        else if (m > 0.58 && e >= 0.50) t = TILE.FOREST;
        else if (m < 0.34 && e > 0.62) t = TILE.DIRT;
        else t = TILE.GRASS;
        tiles[y * W + x] = t;
      }
    }

    // végétation et rochers
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const t = tiles[y * W + x];
        const r = rand(x * 12.9898 + y * 78.233 + 1.7, y * 12.9898 + x * 78.233 + 0.3);
        let o = OBJ.NONE;
        if (t === TILE.FOREST) {
          if (r < 0.55) o = r < 0.22 ? OBJ.PINE : OBJ.TREE;
        } else if (t === TILE.GRASS) {
          if (r < 0.05) o = OBJ.TREE;
          else if (r < 0.068) o = OBJ.ROCK;
        } else if (t === TILE.DIRT) {
          if (r < 0.08) o = OBJ.ROCK;
          else if (r < 0.09) o = OBJ.PINE;
        }
        if (o !== OBJ.NONE) {
          objGrid[y * W + x] = o;
          objects.push({ x, y, t: o });
        }
      }
    }

    return { w: W, h: H, seed, tiles, objGrid, objects };
  }

  /* Site de départ pour le royaume numéro `index` : anneaux concentriques
   * autour du centre, puis recherche en spirale d'une zone 5x5 praticable. */
  function farFromTaken(x, y, taken) {
    for (const t of taken) {
      if (Math.hypot(x - t.x, y - t.y) < 14) return false;
    }
    return true;
  }

  function suitable(world, x, y) {
    let walkable = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const t = world.tiles[(y + dy) * W + (x + dx)];
        if (t < TILE.SAND) return false; // pas d'océan ni d'eau autour du château
        if (t >= TILE.GRASS) walkable++;
      }
    }
    return walkable >= 21;
  }

  function findStartSlot(world, index, taken) {
    taken = taken || [];
    const cx = W / 2;
    const cy = H / 2;
    for (let ring = 0; ring < 8; ring++) {
      const slots = 8;
      const radius = 20 + ring * 8;
      const angle = (index % slots) * (Math.PI * 2 / slots) + ring * 0.5 + index * 0.13;
      const tx = Math.round(cx + Math.cos(angle) * radius);
      const ty = Math.round(cy + Math.sin(angle) * radius);
      for (let r = 0; r < 15; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const x = tx + dx;
            const y = ty + dy;
            if (x < 8 || y < 8 || x >= W - 8 || y >= H - 8) continue;
            if (!farFromTaken(x, y, taken)) continue;
            if (suitable(world, x, y)) return { x, y };
          }
        }
      }
    }
    // secours : balayage complet de la carte
    for (let y = 8; y < H - 8; y += 2) {
      for (let x = 8; x < W - 8; x += 2) {
        if (!farFromTaken(x, y, taken)) continue;
        if (suitable(world, x, y)) return { x, y };
      }
    }
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  /* Dégage les objets autour du point de départ avant de poser le château. */
  function clearObjectsAround(world, x, y, radius) {
    const kept = [];
    for (const o of world.objects) {
      const d = Math.max(Math.abs(o.x - x), Math.abs(o.y - y));
      if (d <= radius) {
        world.objGrid[o.y * W + o.x] = OBJ.NONE;
      } else {
        kept.push(o);
      }
    }
    world.objects = kept;
  }

  // ---------------------------------------------------------------- utilitaires

  function dist(ax, ay, bx, by) {
    return Math.hypot(ax - bx, ay - by);
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function r2(v) { return Math.round(v * 100) / 100; }

  function safeName(raw) {
    let n = String(raw || '').replace(/[^\p{L}\p{N} '\u2019-]/gu, '').trim();
    if (n.length > 16) n = n.slice(0, 16);
    return n || 'Royaume sans nom';
  }

  function randomSecret() {
    try {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const bytes = new Uint8Array(12);
        crypto.getRandomValues(bytes);
        return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) { /* repli ci-dessous */ }
    let s = '';
    for (let i = 0; i < 24; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }

  // ---------------------------------------------------------------- moteur

  function createLocalGame(sink) {
    // sink(objet) : message « serveur » envoyé au client.

    let world = null;
    let owner = null;            // royaume du joueur humain
    let paused = false;           // pause demandée par le joueur (solo)
    let over = false;             // partie terminée
    let overInfo = null;          // { reason, winnerId, winnerName, winnerColor, standings }
    let seasonIdx = 0;            // saison courante (index dans SEASONS)
    let tickCount = 0;
    let nextId = 1;
    let nextBuildingId = 1;
    let startSlots = 0;
    const kingdoms = new Map();  // id -> royaume
    const aiState = new Map();   // id -> état interne de l'IA
    let events = [];
    const occupied = new Map();  // "x,y" -> bâtiment
    let timerTick = null;
    let timerBroadcast = null;
    let onUnload = null;

    // progression du joueur : mission courante + délai avant la suivante
    let quest = null;
    let questCooldown = 0;

    // -------------------------------------------------------------- bâtiments

    function occupyBuilding(b) {
      const def = BUILDINGS[b.type];
      for (let dy = 0; dy < def.h; dy++) {
        for (let dx = 0; dx < def.w; dx++) {
          occupied.set((b.x + dx) + ',' + (b.y + dy), b);
        }
      }
    }
    function freeBuilding(b) {
      const def = BUILDINGS[b.type];
      for (let dy = 0; dy < def.h; dy++) {
        for (let dx = 0; dx < def.w; dx++) {
          occupied.delete((b.x + dx) + ',' + (b.y + dy));
        }
      }
    }

    function takenSpots() {
      const spots = [];
      for (const other of kingdoms.values()) {
        if (other.alive) spots.push({ x: other.castle.x, y: other.castle.y });
      }
      return spots;
    }

    function pushEvent(msg, major) {
      events.unshift({ t: Date.now(), msg, major: !!major });
      if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
    }

    function makeKingdom(name) {
      const id = nextId++;
      const spot = findStartSlot(world, startSlots++, takenSpots());
      clearObjectsAround(world, spot.x, spot.y, 2);
      const k = {
        id,
        name: safeName(name),
        secret: randomSecret(),
        color: COLORS[(id - 1) % COLORS.length],
        alive: true,
        res: Object.assign({}, START_RES),
        pop: START_POP,
        soldiers: 2,   // petite garnison de départ pour tenir les premiers raids
        castle: { x: spot.x, y: spot.y, hp: BUILDINGS.castle.hp },
        buildings: [],
        army: null,
        growth: 0,
        famine: 0,
        crowns: 0,   // châteaux détruits par ce royaume
        lastRaid: 0,
        // progression (missions, XP, combo) : exploitée pour le joueur
        level: 1,
        xp: 0,
        recruited: 0,
        goldEarned: 0,
        combo: 0,
        comboUntil: 0,
        comboBonus: 0,
      };
      const castle = {
        id: 'b' + nextBuildingId++,
        type: 'castle',
        x: spot.x,
        y: spot.y,
        hp: BUILDINGS.castle.hp,
      };
      k.buildings.push(castle);
      occupyBuilding(castle);
      kingdoms.set(id, k);
      return k;
    }

    function buildingAt(x, y) {
      return occupied.get(x + ',' + y) || null;
    }

    function countNearObjects(bld, radius, objType) {
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = bld.x + dx;
          const y = bld.y + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (world.objGrid[y * W + x] === objType) n++;
        }
      }
      return n;
    }

    function canBuild(k, type, x, y) {
      const def = BUILDINGS[type];
      if (!def || type === 'castle') return 'Bâtiment inconnu.';
      if (!k.alive) return 'Votre royaume est tombé.';
      if (!Number.isInteger(x) || !Number.isInteger(y)) return 'Position invalide.';
      if (x < 1 || y < 1 || x + def.w > W - 1 || y + def.h > H - 1) return 'Hors de la carte.';
      const cx = k.castle.x + 0.5;
      const cy = k.castle.y + 0.5;
      const bx = x + def.w / 2 - 0.5;
      const by = y + def.h / 2 - 0.5;
      if (dist(bx, by, cx, cy) > TERRITORY_RADIUS) return 'Hors de votre territoire (autour du château).';
      for (let dy = 0; dy < def.h; dy++) {
        for (let dx = 0; dx < def.w; dx++) {
          const tx = x + dx;
          const ty = y + dy;
          const tile = world.tiles[ty * W + tx];
          if (tile < TILE.GRASS) return 'Impossible de construire sur l\'eau ou la plage.';
          if (world.objGrid[ty * W + tx] !== OBJ.NONE) return 'Le terrain est obstrué (arbre ou rocher).';
          if (buildingAt(tx, ty)) return 'La zone est déjà occupée.';
        }
      }
      for (const [res, cost] of Object.entries(def.cost)) {
        if (k.res[res] < cost) return 'Ressources insuffisantes : ' + cost + ' ' + resName(res) + '.';
      }
      return null;
    }

    function resName(res) {
      return { food: 'nourriture', wood: 'bois', stone: 'pierre', gold: 'or' }[res] || res;
    }

    function doBuild(k, type, x, y) {
      const err = canBuild(k, type, x, y);
      if (err) return err;
      const def = BUILDINGS[type];
      for (const [res, cost] of Object.entries(def.cost)) k.res[res] -= cost;
      const b = { id: 'b' + nextBuildingId++, type, x, y, hp: def.hp };
      k.buildings.push(b);
      occupyBuilding(b);
      // combo de construction + XP (joueur uniquement) : enchaîner les
      // bâtiments dans la fenêtre de temps rapporte de l'or bonus.
      if (k === owner) {
        const nowMs = Date.now();
        k.combo = (nowMs < k.comboUntil) ? Math.min(COMBO_MAX, k.combo + 1) : 1;
        k.comboUntil = nowMs + COMBO_WINDOW_MS;
        k.comboBonus = k.combo >= 2 ? 2 * k.combo : 0;
        if (k.comboBonus > 0) k.res.gold += k.comboBonus;
        addXP(k, 8 + 4 * (k.combo - 1));
      }
      return null;
    }

    function popCap(k) {
      let cap = 0;
      for (const b of k.buildings) cap += BUILDINGS[b.type].popCap || 0;
      return cap;
    }

    function soldierCap(k) {
      let cap = 0;
      for (const b of k.buildings) cap += BUILDINGS[b.type].soldierCap || 0;
      return cap;
    }

    function doRecruit(k) {
      if (!k.alive) return 'Votre royaume est tombé.';
      const cap = soldierCap(k);
      if (cap === 0) return 'Construisez d\'abord une caserne.';
      if (k.soldiers >= cap) return 'Caserne(s) pleine(s) : ' + k.soldiers + '/' + cap + ' soldats.';
      for (const [res, cost] of Object.entries(SOLDIER_COST)) {
        if (k.res[res] < cost) return 'Ressources insuffisantes pour ce soldat.';
      }
      for (const [res, cost] of Object.entries(SOLDIER_COST)) k.res[res] -= cost;
      k.soldiers++;
      k.recruited++;
      if (k === owner) addXP(k, 6);
      return null;
    }

    // ------------------------------------------------------------------ guerre

    function launchAttack(k, targetId, units) {
      if (!k.alive) return 'Votre royaume est tombé.';
      if (k.army) return 'Votre armée est déjà en campagne.';
      if (!Number.isInteger(units) || units < 1) return 'Nombre de soldats invalide.';
      if (units > k.soldiers) return 'Vous n\'avez que ' + k.soldiers + ' soldat(s).';
      const target = kingdoms.get(targetId);
      if (!target || !target.alive) return 'Ce royaume n\'existe pas ou est déjà tombé.';
      if (target.id === k.id) return 'Vous ne pouvez pas vous attaquer vous-même.';
      k.soldiers -= units;
      const d = dist(k.castle.x, k.castle.y, target.castle.x, target.castle.y);
      k.army = {
        targetId: target.id,
        units,
        phase: 'march',           // march | battle | return
        progress: 0,
        dist: Math.max(d, 1),
        timer: 0,
        battle: null,
      };
      return null;
    }

    function tickArmy(k, dt) {
      const army = k.army;
      if (!army) return;
      const target = kingdoms.get(army.targetId);

      if (army.phase === 'march') {
        army.progress += (ARMY_SPEED * dt) / army.dist;
        if (army.progress >= 1) {
          army.progress = 1;
          if (!target || !target.alive) {
            army.phase = 'return';
            return;
          }
          army.phase = 'battle';
          army.timer = BATTLE_SECONDS;
          army.battle = { atkLost: 0, defLost: 0 };
          army.speedBack = Math.max(dist(k.castle.x, k.castle.y, target.castle.x, target.castle.y), 1);
          // seule alerte texte de la guerre : votre château est attaqué
          if (target === owner) pushEvent('⚠️ Votre château est attaqué !', true);
        }
        return;
      }

      if (army.phase === 'battle') {
        army.timer -= dt;
        // Le château peut tomber pendant l'assaut -> la bataille s'arrête
        if (!target || !target.alive || target.castle.hp <= 0) {
          army.phase = 'return';
          return;
        }
        if (target.soldiers > 0) {
          const atkPower = army.units * (0.7 + Math.random() * 0.5);
          const defPower = target.soldiers * (0.95 + Math.random() * 0.5) + 3; // avantage du défenseur
          const defLoss = clamp(Math.round(atkPower * 0.28 * (0.7 + Math.random() * 0.6)), 0, target.soldiers);
          const atkLoss = clamp(Math.round(defPower * 0.24 * (0.7 + Math.random() * 0.6)), 1, army.units);
          target.soldiers -= defLoss;
          army.units -= atkLoss;
          army.battle.atkLost += atkLoss;
          army.battle.defLost += defLoss;
        } else {
          // sac du château : plus aucun défenseur
          const dmg = 30 + army.units * 2;
          target.castle.hp -= dmg;
          target.lastRaid = Date.now();
          if (target.castle.hp <= 0) {
            target.castle.hp = 0;
            army.phase = 'return';
            destroyKingdom(target, k);
            return;
          }
        }
        if (army.timer <= 0 || army.units <= 0) {
          army.phase = 'return';
          if (army.units > 0 && target.soldiers <= 0) {
            // pillage des ressources du vaincu (silencieux : le butin rejoint le topbar)
            let looted = 0;
            for (const res of ['food', 'wood', 'stone', 'gold']) {
              const loot = Math.floor(target.res[res] * 0.3);
              if (loot > 0) {
                target.res[res] -= loot;
                k.res[res] += loot;
                looted += loot;
              }
            }
            // le butin total s'affiche en +N côté client (pièces + son)
            if (looted > 0) {
              army.loot = (army.loot || 0) + looted;
              if (k === owner) {
                addXP(k, Math.max(4, Math.round(looted / 10)));
                k.goldEarned += Math.floor(target.res.gold * 0.3);
              }
            }
          }
        }
        return;
      }

      if (army.phase === 'return') {
        army.progress -= (ARMY_SPEED_BACK * dt) / Math.max(army.speedBack || army.dist, 1);
        if (army.progress <= 0) {
          if (k.alive) k.soldiers += army.units;
          k.army = null;
        }
      }
    }

    function destroyKingdom(target, by) {
      if (!target.alive) return;
      target.alive = false;
      for (const b of target.buildings) freeBuilding(b);
      target.buildings = [];
      target.army = null;
      target.soldiers = 0;
      by.crowns++;
      // gros gain d'XP pour le joueur conquérant
      if (by === owner) addXP(by, 120);
      pushEvent('👑 ' + target.name + ' est tombé !', true);
    }

    // -------------------------------------------------------------- économie

    function tickKingdom(k, dt) {
      if (!k.alive) return;
      let food = 0;
      let wood = 0;
      let stone = 0;
      let gold = 0;
      for (const b of k.buildings) {
        const def = BUILDINGS[b.type];
        if (!def.prod) continue;
        let mult = 1;
        if (def.needsTrees) {
          mult = countNearObjects(b, 3, OBJ.TREE) + countNearObjects(b, 3, OBJ.PINE) >= 4 ? 1.6 : 0.5;
        }
        if (def.needsRocks) {
          mult = countNearObjects(b, 3, OBJ.ROCK) >= 3 ? 1.6 : 0.5;
        }
        if (def.prod.food) food += def.prod.food * mult;
        if (def.prod.wood) wood += def.prod.wood * mult;
        if (def.prod.stone) stone += def.prod.stone * mult;
        if (def.prod.gold) gold += def.prod.gold * mult;
      }

      // le niveau du joueur renforce la production (+2 % par niveau)
      const pm = prodMult(k);
      food *= pm;
      wood *= pm;
      stone *= pm;
      gold *= pm;

      // la saison agit sur les récoltes (l'hiver est rude)
      food *= SEASONS[seasonIdx].mult;

      // entretien
      const upkeep = k.pop * 0.09 + k.soldiers * 0.18;
      k.res.food += food * dt;
      k.res.wood += wood * dt;
      k.res.stone += stone * dt;
      k.res.gold += gold * dt;
      k.res.food -= upkeep * dt;
      k.goldEarned += gold * dt;

      // famine
      if (k.res.food <= 0) {
        k.res.food = 0;
        k.famine += dt;
        if (k.famine >= 10) {
          k.famine = 0;
          if (k.pop > 1) {
            k.pop--;
            pushEvent('Famine à ' + k.name + ' !');
          } else if (k.soldiers > 0) {
            k.soldiers--;
            pushEvent('Famine à ' + k.name + ' !');
          }
        }
      } else {
        k.famine = 0;
      }

      // croissance de la population
      const cap = popCap(k);
      if (k.res.food > 25 && k.pop < cap) {
        k.growth += dt;
        if (k.growth >= 8) {
          k.growth = 0;
          k.pop++;
        }
      } else {
        k.growth = Math.max(0, k.growth - dt * 0.5);
      }

      // régénération lente du château
      if (k.castle.hp < BUILDINGS.castle.hp && Date.now() - k.lastRaid > 20000) {
        k.castle.hp = Math.min(BUILDINGS.castle.hp, k.castle.hp + 1.5 * dt);
      }
    }

    // ------------------------------------------------------- progression joueur
    // XP -> niveaux -> bonus de production (+2 %/niveau) : chaque action
    // (bâtir, recruter, piller, conquérir, mission) fait avancer la barre.

    function addXP(k, amount) {
      k.xp += amount;
      while (k.xp >= xpNeed(k.level)) {
        k.xp -= xpNeed(k.level);
        k.level++;
        k.res.gold += 15 + 10 * (k.level - 1);   // prime de couronnement
      }
    }

    function prodMult(k) {
      return k === owner ? 1 + (k.level - 1) * 0.02 : 1;
    }

    function comboOf(k) {
      if (k !== owner || k.combo < 2 || Date.now() >= k.comboUntil) return null;
      return {
        n: k.combo,
        left: Math.ceil((k.comboUntil - Date.now()) / 1000),
        bonus: k.comboBonus || 0,
      };
    }

    // -------------------------------------------------------------- missions
    // Objectifs courts, récompense immédiate (or + XP), enchaînement
    // automatique. La mesure part d'une base capturée à la création :
    // la barre ne peut pas régresser quand le joueur dépense.

    function countBuildings(k, type) {
      let n = 0;
      for (const b of k.buildings) if (b.type === type) n++;
      return n;
    }

    function newQuest() {
      if (!owner || !owner.alive) return;
      const progress = tickCount / GAME_SECONDS;        // 0..1 sur l'ère
      const era = Math.min(3, Math.floor(progress * 4)); // 0..3 (saisons)
      const pool = [];
      const push = (kind, weight) => {
        for (let i = 0; i < weight; i++) pool.push(kind);
      };
      // économie en début d'ère, guerre ensuite
      push('build:farm', 5);
      push('build:lumber', 4);
      push('build:quarry', 3);
      push('build:house', 3);
      push('build:barracks', 2);
      push('gold', 3);
      push('pop', 3);
      if (soldierCap(owner) > 0) push('recruit', 4);
      if (progress > 0.25) push('crowns', 3);
      const prevKind = quest ? quest.kind : null;
      let kind = pool[Math.floor(Math.random() * pool.length)] || 'build:farm';
      let guard = 0;
      while (kind === prevKind && guard++ < 8) {
        kind = pool[Math.floor(Math.random() * pool.length)] || kind;
      }
      const q = { kind, need: 0, base: 0, have: 0, gold: 0, xp: 0, done: false, at: tickCount };
      switch (kind) {
        case 'build:farm': q.need = 2 + (era > 1 ? 1 : 0); q.gold = 16 + era * 6; q.xp = 22; break;
        case 'build:lumber': q.need = 2; q.gold = 16 + era * 6; q.xp = 22; break;
        case 'build:quarry': q.need = era > 0 ? 2 : 1; q.gold = 18 + era * 6; q.xp = 22; break;
        case 'build:house': q.need = 2; q.gold = 14 + era * 6; q.xp = 20; break;
        case 'build:barracks': q.need = 1; q.gold = 22 + era * 8; q.xp = 30; break;
        case 'recruit': q.need = 4 + era; q.gold = 15 + era * 6; q.xp = 24; break;
        case 'gold': q.need = 70 + era * 45; q.gold = 12 + era * 6; q.xp = 20 + era * 6; break;
        case 'pop': q.need = 3 + era; q.gold = 16 + era * 6; q.xp = 22; break;
        case 'crowns': q.need = 1; q.gold = 60; q.xp = 110; break;
        default: q.need = 2; q.gold = 15; q.xp = 20; break;
      }
      // base : la mission mesure le progrès à partir de maintenant
      if (kind.indexOf('build:') === 0) q.base = countBuildings(owner, kind.slice(6));
      else if (kind === 'recruit') q.base = owner.recruited;
      else if (kind === 'gold') q.base = Math.floor(owner.goldEarned);
      else if (kind === 'pop') q.base = owner.pop;
      else if (kind === 'crowns') q.base = owner.crowns;
      quest = q;
    }

    function questTick() {
      if (!owner || !owner.alive) return;
      if (questCooldown > 0) {
        questCooldown--;
        if (questCooldown === 0) newQuest();
        return;
      }
      if (!quest) {
        if (tickCount >= QUEST_FIRST) newQuest();
        return;
      }
      if (quest.done) return;
      // mission ignorée trop longtemps : elle s'efface sans récompense,
      // la boucle repart aussitôt sur un nouvel objectif
      if (tickCount - quest.at > QUEST_MAX_TICKS) {
        quest = null;
        questCooldown = 2;
        return;
      }
      const kind = quest.kind;
      let have = 0;
      if (kind.indexOf('build:') === 0) have = countBuildings(owner, kind.slice(6)) - quest.base;
      else if (kind === 'recruit') have = owner.recruited - quest.base;
      else if (kind === 'gold') have = Math.floor(owner.goldEarned) - quest.base;
      else if (kind === 'pop') have = owner.pop - quest.base;
      else if (kind === 'crowns') have = owner.crowns - quest.base;
      quest.have = Math.max(0, have);
      if (quest.have >= quest.need) {
        quest.have = quest.need;
        quest.done = true;
        owner.res.gold += quest.gold;
        addXP(owner, quest.xp);
        questCooldown = QUEST_COOLDOWN;
      }
    }

    function questView() {
      if (!quest) return null;
      return { kind: quest.kind, need: quest.need, have: quest.have,
               gold: quest.gold, xp: quest.xp, done: !!quest.done };
    }

    // ------------------------------------------------------------------ IA
    // Chaque royaume rivale « réfléchit » quelques fois par minute : il
    // construit selon ses besoins, recrute puis part en campagne quand
    // son armée est prête. Les compteurs sont en ticks (1 s de jeu).

    function aiTryBuild(k, type) {
      for (let i = 0; i < 70; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 1.5 + Math.random() * (TERRITORY_RADIUS - 2);
        const x = Math.round(k.castle.x + Math.cos(a) * r);
        const y = Math.round(k.castle.y + Math.sin(a) * r);
        if (canBuild(k, type, x, y) === null) {
          doBuild(k, type, x, y);
          return true;
        }
      }
      return false;
    }

    function makeAIKingdoms() {
      for (const name of AI_NAMES) {
        const k = makeKingdom(name);
        const aggression = 0.6 + Math.random() * 0.7;
        aiState.set(k.id, {
          aggression,
          thinkIn: 2 + Math.floor(Math.random() * 3),
          attackIn: Math.round((50 + Math.random() * 50) / aggression),
        });
        // petit départ crédible : ferme, bûcheron et quelques gardes
        k.res.wood += 60;
        k.res.food += 60;
        aiTryBuild(k, 'farm');
        aiTryBuild(k, 'lumber');
        k.soldiers = 3;
      }
    }

    function tickAI(k) {
      if (!k.alive) return;
      const ai = aiState.get(k.id);
      if (!ai) return;
      ai.thinkIn--;
      if (ai.thinkIn > 0) return;
      ai.thinkIn = 2 + Math.floor(Math.random() * 3);

      // 1) construire selon les besoins du royaume
      const rates = ratesOf(k);
      if (rates.food < 0.3 || k.res.food < 35) {
        aiTryBuild(k, 'farm');
      } else if (soldierCap(k) === 0 && k.res.wood >= 45 && k.res.stone >= 22) {
        aiTryBuild(k, 'barracks');            // préparer la guerre
      } else if (k.res.wood < 35) {
        aiTryBuild(k, 'lumber');
      } else if (k.res.stone < 20) {
        aiTryBuild(k, 'quarry');
      } else if (k.pop >= popCap(k) - 1) {
        aiTryBuild(k, 'house');
      } else {
        const pick = ['farm', 'lumber', 'quarry', 'house'][Math.floor(Math.random() * 4)];
        aiTryBuild(k, pick);
      }

      // 2) recruter
      if (soldierCap(k) > 0 && k.soldiers < soldierCap(k)
          && k.res.food > 70 && k.res.gold >= SOLDIER_COST.gold + 4) {
        doRecruit(k);
      }

      // 3) partir en campagne
      if (ai.attackIn > 0) ai.attackIn--;
      if (!k.army && k.soldiers >= 4 && ai.attackIn <= 0) {
        const rivals = Array.from(kingdoms.values()).filter((o) => o.alive && o.id !== k.id);
        if (rivals.length) {
          let target = null;
          if (owner && owner.alive && owner.id !== k.id && Math.random() < 0.65) {
            target = owner;   // l'IA préfère en découdre avec le joueur
          } else {
            target = rivals.reduce((a, b) => ((a.soldiers + a.pop) <= (b.soldiers + b.pop) ? a : b));
          }
          const units = Math.max(4, Math.round(k.soldiers * (0.6 + 0.25 * ai.aggression)));
          if (launchAttack(k, target.id, units) === null) {
            ai.attackIn = Math.round((40 + Math.random() * 45) / ai.aggression);
          } else {
            ai.attackIn = 20;
          }
        }
      }
    }

    // ------------------------------------------------------------- serialization

    function publicOf(k) {
      let army = null;
      if (k.army) {
        const pos = armyPos(k);
        army = {
          x: pos.x,
          y: pos.y,
          units: k.army.units,
          phase: k.army.phase,
          targetId: k.army.targetId,
          loot: k.army.loot || 0,
        };
      }
      return {
        id: k.id,
        name: k.name,
        color: k.color,
        alive: k.alive,
        pop: k.pop,
        soldiers: k.soldiers,
        castle: { x: k.castle.x, y: k.castle.y },
        castleHp: Math.max(0, Math.round(k.castle.hp)),
        castleMaxHp: BUILDINGS.castle.hp,
        buildings: k.buildings.map((b) => ({ id: b.id, type: b.type, x: b.x, y: b.y })),
        army,
        crowns: k.crowns,
        score: scoreOf(k),
      };
    }

    function armyPos(k) {
      const army = k.army;
      if (!army) return { x: k.castle.x, y: k.castle.y };
      const target = kingdoms.get(army.targetId);
      const tx = target ? target.castle.x : k.castle.x;
      const ty = target ? target.castle.y : k.castle.y;
      if (army.phase === 'battle') {
        return { x: tx + 0.5, y: ty + 1.8 };
      }
      if (army.phase === 'return') {
        return {
          x: k.castle.x + (tx - k.castle.x) * Math.max(0, army.progress),
          y: k.castle.y + (ty - k.castle.y) * Math.max(0, army.progress),
        };
      }
      return {
        x: k.castle.x + (tx - k.castle.x) * army.progress,
        y: k.castle.y + (ty - k.castle.y) * army.progress,
      };
    }

    function scoreOf(k) {
      if (!k.alive) return k.crowns * 100;   // un royaume déchu garde ses couronnes
      let v = (k.res.food + k.res.wood + k.res.stone) / 10 + k.res.gold / 5;
      v += k.pop * 2 + k.soldiers * 3 + k.buildings.length * 8 + k.crowns * 100;
      return Math.round(v);
    }

    function privateOf(k) {
      return {
        id: k.id,
        name: k.name,
        color: k.color,
        alive: k.alive,
        res: {
          food: Math.floor(k.res.food),
          wood: Math.floor(k.res.wood),
          stone: Math.floor(k.res.stone),
          gold: Math.floor(k.res.gold),
        },
        rates: ratesOf(k),
        pop: k.pop,
        popCap: popCap(k),
        soldiers: k.soldiers,
        soldierCap: soldierCap(k),
        castleHp: Math.max(0, Math.round(k.castle.hp)),
        castleMaxHp: BUILDINGS.castle.hp,
        castle: { x: k.castle.x, y: k.castle.y },
        army: k.army ? { phase: k.army.phase, units: k.army.units, targetId: k.army.targetId } : null,
        crowns: k.crowns,
        score: scoreOf(k),
        // progression du joueur (XP, niveaux, combo de construction)
        level: k.level,
        xp: Math.floor(k.xp),
        xpNeed: xpNeed(k.level),
        combo: comboOf(k),
        secret: k.secret,
      };
    }

    function ratesOf(k) {
      let food = 0;
      let wood = 0;
      let stone = 0;
      let gold = 0;
      for (const b of k.buildings) {
        const def = BUILDINGS[b.type];
        if (!def.prod) continue;
        let mult = 1;
        if (def.needsTrees) mult = countNearObjects(b, 3, OBJ.TREE) + countNearObjects(b, 3, OBJ.PINE) >= 4 ? 1.6 : 0.5;
        if (def.needsRocks) mult = countNearObjects(b, 3, OBJ.ROCK) >= 3 ? 1.6 : 0.5;
        if (def.prod.food) food += def.prod.food * mult;
        if (def.prod.wood) wood += def.prod.wood * mult;
        if (def.prod.stone) stone += def.prod.stone * mult;
        if (def.prod.gold) gold += def.prod.gold * mult;
      }
      // cohérence avec la production réelle : niveau du joueur + saison
      const pm = prodMult(k);
      food *= pm;
      wood *= pm;
      stone *= pm;
      gold *= pm;
      food *= SEASONS[seasonIdx].mult;
      const upkeep = k.pop * 0.09 + k.soldiers * 0.18;
      return { food: r2(food - upkeep), wood: r2(wood), stone: r2(stone), gold: r2(gold) };
    }

    // ------------------------------------------------------------------ réseau

    function sendWelcome(k) {
      sink({
        type: 'welcome',
        you: privateOf(k),
        world: {
          w: world.w,
          h: world.h,
          tiles: Array.from(world.tiles),
          objects: world.objects,
        },
        kingdoms: Array.from(kingdoms.values()).map(publicOf),
        defs: BUILDINGS,
        soldierCost: SOLDIER_COST,
        events,
        colors: COLORS,
        timeLeft: Math.max(0, GAME_SECONDS - tickCount),
        season: SEASONS[seasonIdx].name,
        quest: questView(),
        gameOver: over ? overInfo : null,
      });
    }

    function handleError(msg) {
      sink({ type: 'error', msg });
    }

    function recolonize(k) {
      const spot = findStartSlot(world, startSlots++, takenSpots());
      clearObjectsAround(world, spot.x, spot.y, 2);
      k.alive = true;
      k.res = Object.assign({}, START_RES_WEAK);
      k.pop = 3;
      k.soldiers = 0;
      k.army = null;
      k.growth = 0;
      k.famine = 0;
      k.castle = { x: spot.x, y: spot.y, hp: BUILDINGS.castle.hp };
      const castle = { id: 'b' + nextBuildingId++, type: 'castle', x: spot.x, y: spot.y, hp: BUILDINGS.castle.hp };
      k.buildings = [castle];
      occupyBuilding(castle);
    }

    // --------------------------------------------------------------- messages

    function freshGame(name) {
      kingdoms.clear();
      aiState.clear();
      occupied.clear();
      events = [];
      nextId = 1;
      nextBuildingId = 1;
      startSlots = 0;
      paused = false;
      over = false;
      overInfo = null;
      seasonIdx = 0;
      tickCount = 0;
      quest = null;
      questCooldown = 0;
      world = generateWorld((Math.random() * 0xffffffff) >>> 0);
      owner = makeKingdom(name);
      makeAIKingdoms();
    }

    function handle(m) {
      if (!m || typeof m.type !== 'string') return;
      try {
        switch (m.type) {
          case 'join': {
            if (owner) { sendWelcome(owner); break; }
            // reprise d'une partie sauvegardée via le secret
            if (m.secret && m.kingdomId) {
              const old = kingdoms.get(Number(m.kingdomId));
              if (old && old.secret === String(m.secret)) {
                if (old.alive) {
                  owner = old;
                  sendWelcome(old);
                  break;
                }
                // royaume tombé : recolonisation immédiate
                owner = old;
                recolonize(old);
                sendWelcome(old);
                break;
              }
              handleError('Aucune partie solo sauvegardée pour ce royaume. Fondez-en un nouveau.');
              break;
            }
            if (kingdoms.size >= MAX_KINGDOMS) {
              handleError('Trop de royaumes (' + MAX_KINGDOMS + ' maximum).');
              break;
            }
            freshGame(String(m.name || ''));
            sendWelcome(owner);
            break;
          }
          case 'build': {
            if (!owner) break;
            const err = doBuild(owner, String(m.building || ''), Math.round(m.x), Math.round(m.y));
            if (err) handleError(err);
            break;
          }
          case 'recruit': {
            if (!owner) break;
            const err = doRecruit(owner);
            if (err) handleError(err);
            break;
          }
          case 'attack': {
            if (!owner) break;
            const err = launchAttack(owner, Number(m.target), Math.round(m.units));
            if (err) handleError(err);
            break;
          }
          case 'recolonize': {
            if (!owner) break;
            if (owner.alive) break;
            recolonize(owner);
            break;
          }
          case 'restart': {
            // nouvelle partie (« Rejouer » ou « Fonder mon royaume ») :
            // on repart de zéro, même si une partie était en cours.
            freshGame(String(m.name || ''));
            sendWelcome(owner);
            break;
          }
          case 'pause': {
            // pause solo : plus aucun tick tant que le menu est ouvert
            paused = !!m.paused && !over;
            break;
          }
          default:
            break;
        }
      } catch (e) {
        console.error('Erreur moteur solo :', e);
      }
      saveGame();
    }

    // -------------------------------------------------------------- boucle jeu

    function tick() {
      if (!world || over || paused) return;
      const dt = 1;
      for (const k of kingdoms.values()) {
        tickKingdom(k, dt);
        tickArmy(k, dt);
        if (aiState.has(k.id)) tickAI(k);
      }
      if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
      questTick();
      tickCount++;

      // changement de saison (toutes les 5 minutes) : l'horloge l'affiche,
      // inutile de verbaliser dans le journal
      const sIdx = Math.min(SEASONS.length - 1, Math.floor(tickCount / SEASON_LENGTH));
      if (sIdx !== seasonIdx) {
        seasonIdx = sIdx;
      }

      // fins de partie possibles
      const alive = [];
      for (const k of kingdoms.values()) if (k.alive) alive.push(k);
      if (alive.length === 1 && kingdoms.size > 1) {
        endGame('domination', alive[0]);
      } else if (owner && !owner.alive) {
        endGame('defeat', bestAlive());
      } else if (tickCount >= GAME_SECONDS) {
        endGame('time', bestAlive());
      }

      if (tickCount % 5 === 0) saveGame();
    }

    function bestAlive() {
      let best = null;
      for (const k of kingdoms.values()) {
        if (!k.alive) continue;
        if (!best || scoreOf(k) > scoreOf(best)) best = k;
      }
      return best;
    }

    function endGame(reason, winner) {
      if (over) return;
      over = true;
      const standings = Array.from(kingdoms.values())
        .map((k) => ({ id: k.id, name: k.name, color: k.color, score: scoreOf(k), alive: k.alive }))
        .sort((a, b) => b.score - a.score);
      overInfo = {
        reason,
        winnerId: winner ? winner.id : null,
        winnerName: winner ? winner.name : '',
        winnerColor: winner ? winner.color : '',
        standings,
      };
      let msg;
      if (reason === 'domination') {
        msg = 'VICTOIRE PAR DOMINATION ! ' + winner.name + ' règne sans partage sur l\'île !';
      } else if (reason === 'time') {
        msg = 'FIN DE L\'ÈRE ! ' + winner.name + ' termine avec le score le plus élevé !';
      } else {
        msg = 'Le château de ' + owner.name + ' est tombé... ' + winner.name + ' l\'emporte sur l\'île.';
      }
      console.info(msg);   // visible en console uniquement : l'écran de fin l'affiche
      saveGame();
      broadcast();
    }

    function broadcast() {
      if (!world) return;
      sink({
        type: 'state',
        you: owner ? privateOf(owner) : null,
        kingdoms: Array.from(kingdoms.values()).map(publicOf),
        events,
        timeLeft: Math.max(0, GAME_SECONDS - tickCount),
        season: SEASONS[seasonIdx].name,
        quest: questView(),
        gameOver: over ? overInfo : null,
      });
    }

    // ------------------------------------------------------------- sauvegarde

    function serializeKingdom(k) {
      return {
        id: k.id,
        name: k.name,
        secret: k.secret,
        color: k.color,
        alive: k.alive,
        res: k.res,
        pop: k.pop,
        soldiers: k.soldiers,
        castle: { x: k.castle.x, y: k.castle.y, hp: k.castle.hp },
        buildings: k.buildings,
        army: k.army,
        growth: k.growth,
        famine: k.famine,
        crowns: k.crowns,
        lastRaid: k.lastRaid,
        level: k.level,
        xp: k.xp,
        recruited: k.recruited,
        goldEarned: k.goldEarned,
        combo: k.combo,
        comboUntil: k.comboUntil,
        comboBonus: k.comboBonus,
      };
    }

    function saveGame() {
      if (!world || kingdoms.size === 0) return;
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify({
          v: 2,
          seed: world.seed,
          nextId,
          nextBuildingId,
          startSlots,
          over,
          overInfo,
          seasonIdx,
          tickCount,
          kingdoms: Array.from(kingdoms.values()).map(serializeKingdom),
          events,
          ai: Array.from(aiState.entries()),
          quest,
          questCooldown,
        }));
      } catch (e) { /* stockage indisponible : on continue sans sauvegarde */ }
    }

    function tryRestore() {
      let data = null;
      try { data = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return; }
      if (!data || data.v !== 2 || !Array.isArray(data.kingdoms) || !data.kingdoms.length) return;
      world = generateWorld(data.seed >>> 0);
      kingdoms.clear();
      aiState.clear();
      occupied.clear();
      nextId = data.nextId || 1;
      nextBuildingId = data.nextBuildingId || 1;
      startSlots = data.startSlots || 0;
      over = !!data.over;
      overInfo = data.overInfo || null;
      seasonIdx = data.seasonIdx || 0;
      tickCount = data.tickCount || 0;
      for (const kd of data.kingdoms) {
        const k = {
          id: kd.id,
          name: kd.name,
          secret: kd.secret,
          color: kd.color,
          alive: !!kd.alive,
          res: kd.res,
          pop: kd.pop,
          soldiers: kd.soldiers,
          castle: kd.castle,
          buildings: Array.isArray(kd.buildings) ? kd.buildings : [],
          army: kd.army || null,
          growth: kd.growth || 0,
          famine: kd.famine || 0,
          crowns: kd.crowns || 0,
          lastRaid: kd.lastRaid || 0,
          level: kd.level || 1,
          xp: kd.xp || 0,
          recruited: kd.recruited || 0,
          goldEarned: kd.goldEarned || 0,
          combo: kd.combo || 0,
          comboUntil: kd.comboUntil || 0,
          comboBonus: kd.comboBonus || 0,
        };
        kingdoms.set(k.id, k);
        for (const b of k.buildings) occupyBuilding(b);
        if (k.alive) clearObjectsAround(world, k.castle.x, k.castle.y, 2);
      }
      events = Array.isArray(data.events) ? data.events : [];
      if (Array.isArray(data.ai)) {
        for (const pair of data.ai) aiState.set(pair[0], pair[1]);
      }
      quest = data.quest || null;
      questCooldown = data.questCooldown || 0;
      // le royaume humain est celui qui n'est pas piloté par l'IA
      owner = null;
      for (const k of kingdoms.values()) {
        if (!aiState.has(k.id)) { owner = k; break; }
      }
    }

    // ------------------------------------------------------------- cycle de vie

    function start() {
      if (timerTick) return;
      timerTick = setInterval(() => {
        try { tick(); } catch (e) { console.error('Erreur tick solo :', e); }
      }, 1000);
      timerBroadcast = setInterval(() => {
        try { broadcast(); } catch (e) { console.error('Erreur diffusion solo :', e); }
      }, 500);
      if (typeof window !== 'undefined') {
        onUnload = () => saveGame();
        window.addEventListener('beforeunload', onUnload);
        window.addEventListener('pagehide', onUnload);
      }
    }

    function dispose() {
      clearInterval(timerTick);
      clearInterval(timerBroadcast);
      timerTick = null;
      timerBroadcast = null;
      if (onUnload && typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', onUnload);
        window.removeEventListener('pagehide', onUnload);
        onUnload = null;
      }
      saveGame();
    }

    // restaure une éventuelle partie sauvegardée dès la création
    tryRestore();

    return { handle, start, dispose, tick, broadcast };
  }

  // ---------------------------------------------------------------- socket locale
  // Même interface que WebSocket (readyState, send, close) : le moteur
  // se branche derrière net.js sans toucher au reste du client.

  function createLocalSocket(opts) {
    let sock = null;
    const game = createLocalGame((msg) => {
      if (sock && sock.readyState === 1 && opts.onmessage) {
        opts.onmessage(JSON.stringify(msg));
      }
    });
    sock = {
      readyState: 0,
      send(str) {
        if (sock.readyState !== 1) return;
        let m;
        try { m = JSON.parse(str); } catch (e) { return; }
        game.handle(m);
      },
      close() {
        if (sock.readyState === 3) return;
        sock.readyState = 3;
        game.dispose();
      },
      open() {
        if (sock.readyState !== 0) return;
        sock.readyState = 1;
        game.start();
        if (opts.onopen) opts.onopen();
      },
    };
    return sock;
  }

  const RLEngine = {
    createLocalSocket,
    createLocalGame,   // exposé aussi pour les tests automatisés
    generateWorld,
    BUILDINGS,
    SOLDIER_COST,
    COLORS,
  };

  if (typeof window !== 'undefined') window.RLEngine = RLEngine;
  else if (typeof module !== 'undefined') module.exports = RLEngine;
})();
