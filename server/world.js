'use strict';

/*
 * Generation du monde partage : carte de 96x96 tuiles avec biomes
 * (ocean, eau, plage, prairie, foret, terre), arbres et rochers.
 * Bruit "value noise" deterministe, sans dependance externe.
 */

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
      // ile : le relief descend vers les bords de la carte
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

  // vegetation et rochers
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

  return { w: W, h: H, tiles, objGrid, objects, TILE, OBJ };
}

/* Site de depart pour le royaume numero `index` : anneaux concentriques
 * autour du centre, puis recherche en spirale d'une zone 5x5 praticable.
 * `taken` liste des spots deja occupes par d'autres royaumes vivants. */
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
      if (t < TILE.SAND) return false; // pas d'ocean ni d'eau autour du chateau
      if (t >= TILE.GRASS) walkable++;
    }
  }
  return walkable >= 21;
}

/* Degaage les objets autour du point de depart avant de poser le chateau. */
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

module.exports = { W, H, TILE, OBJ, generateWorld, findStartSlot, clearObjectsAround, suitable };
