'use strict';

/*
 * Logique du jeu côté serveur : royaumes, ressources, population,
 * construction, recrutement, guerre et diffusion de l'état aux clients.
 * Le serveur fait autorité ; les clients ne font que demander des actions.
 */

const crypto = require('crypto');
const { TILE, OBJ, findStartSlot, clearObjectsAround, W, H } = require('./world');

// ---------------------------------------------------------------- constantes

const BUILDINGS = {
  castle: {
    name: 'Château', w: 2, h: 2, cost: {}, hp: 600,
    prod: { gold: 0.35 }, popCap: 8,
    desc: 'Cœur du royaume. +0,35 or/s (impôts). +8 habitants.',
  },
  farm: {
    name: 'Ferme', w: 1, h: 1, cost: { wood: 25 }, hp: 120,
    prod: { food: 1.1 },
    desc: '+1,1 nourriture/s.',
  },
  lumber: {
    name: 'Bûcheron', w: 1, h: 1, cost: { wood: 15, food: 15 }, hp: 100,
    prod: { wood: 0.9 }, needsTrees: true,
    desc: '+0,9 bois/s. Production x1,6 près des arbres, x0,5 sinon.',
  },
  quarry: {
    name: 'Carrière', w: 1, h: 1, cost: { wood: 35, food: 15 }, hp: 120,
    prod: { stone: 0.55 }, needsRocks: true,
    desc: '+0,55 pierre/s. Production x1,6 près des rochers, x0,5 sinon.',
  },
  house: {
    name: 'Maison', w: 1, h: 1, cost: { wood: 20, stone: 10 }, hp: 90,
    popCap: 6,
    desc: '+6 capacité de population.',
  },
  barracks: {
    name: 'Caserne', w: 1, h: 1, cost: { wood: 30, stone: 12 }, hp: 180,
    soldierCap: 10,
    desc: 'Permet de recruter jusqu\'à 10 soldats (par caserne).',
  },
};

const SOLDIER_COST = { food: 18, gold: 6 };
const START_RES = { food: 120, wood: 90, stone: 40, gold: 15 };
const START_RES_WEAK = { food: 80, wood: 55, stone: 25, gold: 10 };
const START_POP = 5;
const TERRITORY_RADIUS = 6.5;      // distance max de construction autour du château
const ARMY_SPEED = 1.9;            // tuiles/s à l'aller
const ARMY_SPEED_BACK = 2.6;       // tuiles/s au retour
const BATTLE_SECONDS = 8;          // durée d'une bataille
const MAX_KINGDOMS = 12;
const MAX_EVENTS = 25;

const COLORS = [
  '#e2453c', '#3c78e2', '#3cb54a', '#e2a53c', '#9a4fe2', '#3cb5b0',
  '#e23c9a', '#8a9a3c', '#e2693c', '#5a6ae2', '#4a9a2c', '#c23cb5',
];

// ---------------------------------------------------------------- utilitaires

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function r1(v) { return Math.round(v * 10) / 10; }
function r2(v) { return Math.round(v * 100) / 100; }

function safeName(raw) {
  let n = String(raw || '').replace(/[^\p{L}\p{N} '\u2019-]/gu, '').trim();
  if (n.length > 16) n = n.slice(0, 16);
  return n || 'Royaume sans nom';
}

// ---------------------------------------------------------------- création

function createGame(world) {
  const kingdoms = new Map();      // id -> royaume
  const conns = new Set();         // connexions websocket ouvertes
  const connOwner = new Map();     // conn -> ownerId
  const events = [];               // journal partagé
  let nextId = 1;
  let nextBuildingId = 1;
  let startSlots = 0;

  // Occupation des tuiles par les bâtiments : "x,y" -> building
  const occupied = new Map();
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
      ownerId: 'owner-' + id,
      secret: crypto.randomBytes(12).toString('hex'),
      color: COLORS[(id - 1) % COLORS.length],
      alive: true,
      res: Object.assign({}, START_RES),
      pop: START_POP,
      soldiers: 0,
      castle: { x: spot.x, y: spot.y, hp: BUILDINGS.castle.hp },
      buildings: [],
      army: null,
      growth: 0,
      famine: 0,
      crowns: 0,   // châteaux détruits par ce royaume
      lastRaid: 0,
      taxChest: 0,      // impôts accumulés au château (encaissés au clic)
      taxCollected: 0,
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

  // -------------------------------------------------------------- bâtiments

  function buildingAt(x, y) {
    return occupied.get(x + ',' + y) || null;
  }

  function countNearObjects(k, bld, radius, objType) {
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
    pushEvent(k.name + ' a construit : ' + def.name + '.');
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
    pushEvent('L\'armée de ' + k.name + ' (' + units + ' soldats) marche sur ' + target.name + ' !', true);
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
          pushEvent('L\'armée de ' + k.name + ' rentre : la cible n\'existe plus.');
          return;
        }
        army.phase = 'battle';
        army.timer = BATTLE_SECONDS;
        army.battle = { atkLost: 0, defLost: 0 };
        army.speedBack = Math.max(dist(k.castle.x, k.castle.y, target.castle.x, target.castle.y), 1);
        pushEvent('Bataille : l\'armée de ' + k.name + ' attaque ' + target.name + ' !', true);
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
          // pillage des ressources du vaincu
          let looted = 0;
          for (const res of ['food', 'wood', 'stone', 'gold']) {
            const loot = Math.floor(target.res[res] * 0.3);
            if (loot > 0) {
              target.res[res] -= loot;
              k.res[res] += loot;
              looted += loot;
            }
          }
          // cumul affiché côté client (pièces + son de butin)
          if (looted > 0) army.loot = (army.loot || 0) + looted;
          pushEvent(k.name + ' a pillé le royaume de ' + target.name + ' (' + looted + ' ressources) !', true);
        } else if (army.units > 0) {
          pushEvent('L\'assaut de ' + k.name + ' sur ' + target.name + ' a été repoussé !');
        } else {
          pushEvent('L\'armée de ' + k.name + ' a été anéantie par ' + target.name + ' !', true);
        }
      }
      return;
    }

    if (army.phase === 'return') {
      army.progress -= (ARMY_SPEED_BACK * dt) / Math.max(army.speedBack || army.dist, 1);
      if (army.progress <= 0) {
        if (k.alive) {
          k.soldiers += army.units;
          if (army.units > 0) pushEvent(army.units + ' soldat(s) de ' + k.name + ' sont rentrés au château.');
        }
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
    pushEvent('LE CHÂTEAU DE ' + target.name.toUpperCase() + ' EST TOMBÉ ! ' + by.name + ' règne désormais sur ses terres.', true);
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
        mult = countNearObjects(k, b, 3, OBJ.TREE) + countNearObjects(k, b, 3, OBJ.PINE) >= 4 ? 1.6 : 0.5;
      }
      if (def.needsRocks) {
        mult = countNearObjects(k, b, 3, OBJ.ROCK) >= 3 ? 1.6 : 0.5;
      }
      if (def.prod.food) food += def.prod.food * mult;
      if (def.prod.wood) wood += def.prod.wood * mult;
      if (def.prod.stone) stone += def.prod.stone * mult;
      if (def.prod.gold) gold += def.prod.gold * mult;
    }

    // entretien
    const upkeep = k.pop * 0.09 + k.soldiers * 0.18;
    k.res.food += food * dt;
    k.res.wood += wood * dt;
    k.res.stone += stone * dt;
    // or du château : s'accumule dans le coffre, encaissé au clic
    // (les joueurs multi sont tous humains)
    k.taxChest = Math.min(30, k.taxChest + gold * dt);
    k.res.food -= upkeep * dt;

    // famine
    if (k.res.food <= 0) {
      k.res.food = 0;
      k.famine += dt;
      if (k.famine >= 10) {
        k.famine = 0;
        if (k.pop > 1) {
          k.pop--;
          pushEvent(k.name + ' subit la famine : un habitant est mort.');
        } else if (k.soldiers > 0) {
          k.soldiers--;
          pushEvent(k.name + ' subit la famine : un soldat a déserté.');
        }
      }
    } else {
      k.famine = 0;
    }

    // croissance de la population
    const cap = popCap(k);
    if (k.res.food > 40 && k.pop < cap) {
      k.growth += dt;
      if (k.growth >= 14) {
        k.growth = 0;
        k.pop++;
        pushEvent(k.name + ' accueille un nouvel habitant (' + k.pop + ').');
      }
    } else {
      k.growth = Math.max(0, k.growth - dt * 0.5);
    }

    // régénération lente du château
    if (k.castle.hp < BUILDINGS.castle.hp && Date.now() - k.lastRaid > 20000) {
      k.castle.hp = Math.min(BUILDINGS.castle.hp, k.castle.hp + 1.5 * dt);
    }
  }

  // ------------------------------------------------------------- sérialisation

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
    if (!k.alive) return 0;
    let v = (k.res.food + k.res.wood + k.res.stone) / 10 + k.res.gold / 5;
    v += k.pop * 2 + k.soldiers * 3 + k.buildings.length * 8 + k.crowns * 50;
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
      // impôts prêts à être encaissés (clic sur le château)
      taxReady: Math.floor(k.taxChest),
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
      if (def.needsTrees) mult = countNearObjects(k, b, 3, OBJ.TREE) + countNearObjects(k, b, 3, OBJ.PINE) >= 4 ? 1.6 : 0.5;
      if (def.needsRocks) mult = countNearObjects(k, b, 3, OBJ.ROCK) >= 3 ? 1.6 : 0.5;
      if (def.prod.food) food += def.prod.food * mult;
      if (def.prod.wood) wood += def.prod.wood * mult;
      if (def.prod.stone) stone += def.prod.stone * mult;
      if (def.prod.gold) gold += def.prod.gold * mult;
    }
    const upkeep = k.pop * 0.09 + k.soldiers * 0.18;
    return { food: r2(food - upkeep), wood: r2(wood), stone: r2(stone), gold: r2(gold) };
  }

  // ------------------------------------------------------------------ réseau

  function sendWelcome(conn, k) {
    conn.sendJson({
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
    });
  }

  function handleError(conn, msg) {
    conn.sendJson({ type: 'error', msg });
  }

  function handleConnection(conn) {
    conns.add(conn);
    conn.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch (e) { return; }
      if (!m || typeof m.type !== 'string') return;
      const ownerId = connOwner.get(conn);
      const k = ownerId ? kingdoms.get(ownerId) : null;

      try {
        switch (m.type) {
          case 'join': {
            if (k) { sendWelcome(conn, k); break; }
            // reprise d'un royaume existant via le secret
            if (m.secret && m.kingdomId) {
              const old = kingdoms.get(Number(m.kingdomId));
              if (old && old.secret === String(m.secret)) {
                if (old.alive) {
                  connOwner.set(conn, old.id);
                  old.ownerId = 'owner-' + old.id;
                  sendWelcome(conn, old);
                  pushEvent(old.name + ' a repris le trône.');
                  break;
                }
                // royaume tombé : on autorise une recolonisation immédiate
                connOwner.set(conn, old.id);
                recolonize(old);
                sendWelcome(conn, old);
                break;
              }
            }
            if (kingdoms.size >= MAX_KINGDOMS) {
              handleError(conn, 'Le serveur est plein (' + MAX_KINGDOMS + ' royaumes maximum).');
              break;
            }
            const nk = makeKingdom(m.name);
            connOwner.set(conn, nk.id);
            sendWelcome(conn, nk);
            pushEvent('Le royaume ' + nk.name + ' vient d\'être fondé !', true);
            break;
          }
          case 'build': {
            if (!k) break;
            const err = doBuild(k, String(m.building || ''), Math.round(m.x), Math.round(m.y));
            if (err) handleError(conn, err);
            break;
          }
          case 'recruit': {
            if (!k) break;
            const err = doRecruit(k);
            if (err) handleError(conn, err);
            break;
          }
          case 'attack': {
            if (!k) break;
            const err = launchAttack(k, Number(m.target), Math.round(m.units));
            if (err) handleError(conn, err);
            break;
          }
          case 'tax': {
            // encaisser les impôts du château (clic du joueur)
            if (!k || !k.alive) break;
            const amount = Math.floor(k.taxChest);
            if (amount >= 1) {
              k.taxChest -= amount;
              k.res.gold += amount;
              k.taxCollected++;
            }
            break;
          }
          case 'recolonize': {
            if (!k) break;
            if (k.alive) break;
            recolonize(k);
            pushEvent(k.name + ' a fondé un nouveau royaume sur d\'autres terres.');
            break;
          }
          default:
            break;
        }
      } catch (e) {
        console.error('Erreur traitement message :', e);
      }
    });

    conn.on('close', () => {
      conns.delete(conn);
      connOwner.delete(conn);
    });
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

  // -------------------------------------------------------------- boucle jeu

  function tick() {
    const dt = 1;
    for (const k of kingdoms.values()) {
      tickKingdom(k, dt);
      tickArmy(k, dt);
    }
    // nettoyage périodique des journaux
    if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
  }

  function broadcast() {
    if (conns.size === 0) return;
    const kingdomsPublic = Array.from(kingdoms.values()).map(publicOf);
    for (const conn of conns) {
      const ownerId = connOwner.get(conn);
      const k = ownerId ? kingdoms.get(ownerId) : null;
      conn.sendJson({
        type: 'state',
        you: k ? privateOf(k) : null,
        kingdoms: kingdomsPublic,
        events,
      });
    }
  }

  return {
    handleConnection,
    tick,
    broadcast,
    _state: { kingdoms, events, occupied },
  };
}

module.exports = { createGame, BUILDINGS, SOLDIER_COST, COLORS };
