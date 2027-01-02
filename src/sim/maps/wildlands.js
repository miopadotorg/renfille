// Open ground with real hills, rebuilt from every seed: dunes, tundra or moor.
// The two halves are the same turned 180°, so neither squad gets the high ground.
import { createMap } from '../mapkit.js';
import { Terrain, makeNoise, levelGround } from '../terrain.js';
import { makeRng } from '../../core/math.js';
import { settle } from './generate.js';

const HALF_W = 26;
const HALF_D = 34;

export const BIOMES = {
  dunes: {
    names: ['Amber Dunes', 'Red Wash', 'Saltpan Ridge', 'Mirage Flats'],
    rock: 'stone', wall: 'plasterWarm', roll: 13,
    theme: {
      sky: ['#2f6fc4', '#8ec3ee', '#f3ead2'], fog: '#e0cfae', fogNear: 55, fogFar: 190,
      sun: { color: '#fff0cc', intensity: 3, dir: [0.45, 0.75, 0.4] },
      ambient: { sky: '#bcd8f5', ground: '#b89a6a', intensity: 1.15 },
      ground: 'sand', cliff: 'rock', dust: '#e0caa0', horizon: 'hills', photoSky: 'noon', particles: 'dust',
    },
  },
  tundra: {
    names: ['White Saddle', 'Frozen Col', 'Rime Valley', 'Northern Pass'],
    rock: 'rock', wall: 'concrete', roll: 14,
    theme: {
      sky: ['#5a7796', '#a9bdd0', '#e9eef2'], fog: '#c3cfd9', fogNear: 40, fogFar: 160,
      sun: { color: '#e6f0ff', intensity: 2.3, dir: [0.55, 0.55, -0.4] },
      ambient: { sky: '#d5e4f5', ground: '#8795a8', intensity: 1.35 },
      ground: 'snow', cliff: 'rock', dust: '#eef3f8', horizon: 'hills', photoSky: 'snow', snowfall: true,
    },
  },
  moor: {
    names: ['Heather Fell', 'Broken Moor', 'Greyback Downs', 'Old Barrows'],
    rock: 'rock', wall: 'stone', roll: 15,
    theme: {
      sky: ['#3d4a66', '#8794a8', '#d9c9b4'], fog: '#a8aca8', fogNear: 40, fogFar: 160,
      sun: { color: '#ffd9a8', intensity: 2.5, dir: [-0.5, 0.55, 0.65] },
      ambient: { sky: '#b9c4dc', ground: '#6a6650', intensity: 1.5 },
      ground: 'grass', cliff: 'rock', dust: '#a89c7c', horizon: 'hills', photoSky: 'dusk', particles: 'dust',
    },
  },
};
export const BIOME_IDS = Object.keys(BIOMES);

const smooth = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function buildTerrain(seed, biome) {
  const noise = makeNoise(seed);
  const cols = HALF_W * 2 + 1;
  const rows = HALF_D * 2 + 1;
  const heights = new Float32Array(cols * rows);
  const shape = (x, z) => {
    const n = (noise(x * 0.075 + 40, z * 0.075 + 40) + noise(-x * 0.075 + 40, -z * 0.075 + 40)) / 2;
    let h = Math.max(0, n - 0.4) * biome.roll;
    // A knoll in the middle and a broken ridge in front of each base.
    h += 2.6 * Math.exp(-(x * x + z * z) / 55);
    const gap = smooth(2.5, 6, Math.abs(Math.abs(x) - 9));
    h += 2.4 * gap * Math.exp(-((Math.abs(z) - 15) ** 2) / 11);
    return h;
  };
  // Level ground where squads start and objectives sit.
  const flats = [[0, 0, 4.2], [-17, 0, 3.6], [17, 0, 3.6], [14, -12, 3.6], [-14, 12, 3.6]].map(([x, z, r]) => [x, z, r, shape(x, z)]);
  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const x = ix - HALF_W;
      const z = iz - HALF_D;
      let h = shape(x, z);
      for (const [fx, fz, r, level] of flats) {
        const w = 1 - smooth(r, r + 4, Math.hypot(x - fx, z - fz));
        h += (level - h) * w;
      }
      h += (0.6 - h) * smooth(22, 27, Math.abs(z));
      heights[iz * cols + ix] = h;
    }
  }
  levelGround(heights, cols, rows, flats, 0.42);
  return new Terrain(HALF_W, HALF_D, heights);
}

// A box standing on the slope: its base sinks into the lowest corner.
function standing(k, t, x, z, w, h, d, mat, opts) {
  const low = t.lowestUnder(x, z, w, d);
  const top = t.heightAt(x, z) + h;
  // Heights are symmetric, so the mirrored box sits just as well.
  k.box(x, low - 0.3, z, w, top - low + 0.3, d, mat, opts);
}

// Whether any box from `from` onwards reaches well into one placed before it.
function clashes(boxes, from) {
  const into = 0.15;
  for (let i = from; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = 0; j < from; j++) {
      const b = boxes[j];
      if (a.x1 - b.x0 > into && b.x1 - a.x0 > into && a.z1 - b.z0 > into && b.z1 - a.z0 > into) return true;
    }
  }
  return false;
}

const COVER = {
  rocks(k, t, rng, x, z, biome) {
    const big = rng.range(1.8, 3.4);
    standing(k, t, x, z, big, rng.range(1.3, 2.6), big * rng.range(0.7, 1.1), biome.rock, { shape: 'rock' });
    for (let i = rng.int(3); i > 0; i--) {
      const s = rng.range(0.8, 1.5);
      const a = rng() * Math.PI * 2;
      standing(k, t, x + Math.cos(a) * big * 0.75, z + Math.sin(a) * big * 0.75, s, rng.range(0.6, 1.2), s, biome.rock, { shape: 'rock' });
    }
  },
  ruin(k, t, rng, x, z, biome) {
    const len = 3 + rng.int(3) * 1.5;
    const side = rng.chance(0.5) ? 1 : -1;
    for (let u = -len / 2; u < len / 2; u += 1.5) standing(k, t, x + u + 0.75, z, 1.5, rng.range(1.15, 2.5), 0.45, biome.wall);
    for (let v = 0.75; v < 3; v += 1.5) standing(k, t, x + side * (len / 2 - 0.25), z + side * v, 0.45, rng.range(0.9, 2.1), 1.5, biome.wall);
  },
  crates(k, t, rng, x, z) {
    standing(k, t, x, z, 1.15, 1.15, 1.15, 'wood');
    standing(k, t, x + 1.2, z + 0.1, 1.15, 1.15, 1.15, rng.chance(0.4) ? 'crateMetal' : 'wood');
    if (rng.chance(0.5)) standing(k, t, x + 0.6, z - 1.2, 0.7, 1.1, 0.7, 'barrel', { shape: 'cylinder' });
  },
  container(k, t, rng, x, z) {
    const alongX = rng.chance(0.5);
    standing(k, t, x, z, alongX ? 6 : 2.5, 2.6, alongX ? 2.5 : 6, rng.pick(['containerOrange', 'containerBlue', 'containerRed']));
  },
};

function layout(seed, biomeId) {
  const rng = makeRng(seed);
  const id = biomeId || rng.pick(BIOME_IDS);
  const biome = BIOMES[id];
  const terrain = buildTerrain(seed, biome);
  const k = createMap({
    id: `wildlands-${seed}`,
    name: rng.pick(biome.names),
    desc: 'Procedural hills.',
    halfW: HALF_W,
    halfD: HALF_D,
    biome: id,
    theme: biome.theme,
    seed,
    terrain,
  });
  // The edge is a rock face, drawn with the landscape beyond it.
  k.box(0, 0, -HALF_D - 0.5, HALF_W * 2 + 2, 14, 1, 'rock', { noStand: true, hidden: true });
  k.box(0, 0, HALF_D + 0.5, HALF_W * 2 + 2, 14, 1, 'rock', { noStand: true, hidden: true });
  k.box(-HALF_W - 0.5, 0, 0, 1, 14, HALF_D * 2, 'rock', { noStand: true, hidden: true });
  k.box(HALF_W + 0.5, 0, 0, 1, 14, HALF_D * 2, 'rock', { noStand: true, hidden: true });

  const keepClear = [[0, 0, 4.5], [-17, 0, 4], [17, 0, 4], [14, -12, 4], [-14, 12, 4]];
  const kinds = ['rocks', 'rocks', 'rocks', 'ruin', 'ruin', 'crates', 'crates', 'container'];
  const spots = [];
  k.sym(() => {
    // Cover beside the flags, which the scattered pieces make way for.
    standing(k, terrain, -17, 2.6, 2.8, 1.15, 0.6, biome.wall);
    standing(k, terrain, -2.8, 3.2, 1.8, 1.3, 1.6, biome.rock, { shape: 'rock' });
    for (const z of [3.5, 10, 16.5, 22]) {
      for (const x of [-20, -10, 0, 10, 20]) {
        const px = x + rng.range(-2.2, 2.2);
        const pz = z + rng.range(-1.5, 1.5);
        if (keepClear.some(([cx, cz, r]) => Math.hypot(px - cx, pz - cz) < r + 1 || Math.hypot(-px - cx, -pz - cz) < r + 1)) continue;
        if (rng.chance(0.14)) continue;
        const before = k.map.boxes.length;
        COVER[rng.pick(kinds)](k, terrain, rng, px, pz, biome);
        // Two pieces that would grow into each other: the later one is left out.
        if (clashes(k.map.boxes, before)) k.map.boxes.length = before;
        spots.push([px + rng.pick([-3, 3]), pz + rng.range(-1, 1)]);
      }
    }
    // Screens in front of the spawns.
    for (const x of [-15, -4, 7, 17]) standing(k, terrain, x + rng.range(-1, 1), 26.5, rng.range(4, 6), 2.8, 1.4, biome.rock, { shape: 'rock' });
    for (const x of [-12, -7, -2, 3, 8, 13]) k.spawn(x, 31, 0, terrain.heightAt(x, 31));
    for (const [x, z] of spots) k.hotspot(x, z, terrain.heightAt(x, z));
  });

  k.zone('A', -17, 0, 3.2, terrain.heightAt(-17, 0));
  k.zone('B', 0, 0, 3.2, terrain.heightAt(0, 0));
  k.zone('C', 17, 0, 3.2, terrain.heightAt(17, 0));
  for (const [x, z] of [[0, 0], [14, -12], [-14, 12]]) k.hill(x, z, 3.5, terrain.heightAt(x, z));
  return k.map;
}

export function generateWildlands(seed = 1, biomeId = null) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const map = layout((seed + attempt * 7919) >>> 0, biomeId);
    if (!settle(map)) continue;
    map.id = `wildlands-${seed}${biomeId ? `-${biomeId}` : ''}`;
    map.seed = seed;
    map.attempts = attempt + 1;
    return map;
  }
  throw new Error(`no playable wildlands for seed ${seed}`);
}
