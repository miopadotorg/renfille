// A whole district from one seed: a village in the middle, walled outposts,
// farms, woods, rocks and ruins across 180 x 240 m of rolling ground, for up to
// fifty a side. The two halves are the same turned 180°.
import { createMap } from '../mapkit.js';
import { Terrain, makeNoise, limitSlopes } from '../terrain.js';
import { makeRng } from '../../core/math.js';
import { BIOMES } from './wildlands.js';

const HALF_W = 90;
const HALF_D = 120;

const NAMES = {
  dunes: ['Amber Expanse', 'Long Mirage', 'Red Country'],
  tundra: ['White Reach', 'The Long Winter', 'Frozen March'],
  moor: ['Greyback Country', 'Broad Heather', 'The Old Shire'],
};
const WOODS = { dunes: 0.5, tundra: 0.8, moor: 1 };

const smooth = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Places that need level ground: [x, z, radius]. Each also has a mirror image.
const FLATS = [[0, 0, 25], [0, 106, 24], [58, 0, 15], [46, 56, 13], [-46, 52, 13]];

function buildTerrain(seed) {
  const noise = makeNoise(seed);
  const cols = HALF_W * 2 + 1;
  const rows = HALF_D * 2 + 1;
  const both = (x, z, f) => (noise(x * f + 60, z * f + 60) + noise(-x * f + 60, -z * f + 60)) / 2;
  const shape = (x, z) => Math.max(0, both(x, z, 0.022) - 0.36) * 26 + (both(x, z, 0.09) - 0.5) * 1.1;
  const flats = [];
  for (const [x, z, r] of FLATS) {
    const level = Math.max(0.3, shape(x, z));
    flats.push([x, z, r, level]);
    if (x || z) flats.push([-x, -z, r, level]);
  }
  const heights = new Float32Array(cols * rows);
  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const x = ix - HALF_W;
      const z = iz - HALF_D;
      let h = Math.max(0, shape(x, z));
      for (const [fx, fz, r, level] of flats) {
        const d = Math.hypot(x - fx, z - fz);
        if (d < r + 12) h += (level - h) * (1 - smooth(r, r + 12, d));
      }
      heights[iz * cols + ix] = h;
    }
  }
  limitSlopes(heights, cols, rows, 0.4);
  return new Terrain(HALF_W, HALF_D, heights);
}

function layout(seed, biomeId) {
  const rng = makeRng(seed);
  const id = biomeId || rng.pick(Object.keys(NAMES));
  const biome = BIOMES[id];
  const terrain = buildTerrain(seed);
  const k = createMap({
    id: 'openworld',
    name: rng.pick(NAMES[id]),
    desc: 'Open country.',
    halfW: HALF_W,
    halfD: HALF_D,
    biome: id,
    // Open country needs to be seen across.
    theme: { ...biome.theme, fogNear: 90, fogFar: 330 },
    seed,
    terrain,
    big: true,
    maxTeam: 50,
    navCell: 1.2,
    stride: 0.9,
    meshCell: 1,
    tile: 30,
    rockDetail: 9,
    shadowReach: 55,
    timeScale: 1.6,
    spawnCap: 45,
    settle: true,
    rally: [[], []],
  });
  const ground = (x, z) => terrain.heightAt(x, z);

  // The edge is a rock face, drawn with the landscape beyond it.
  k.box(0, 0, -HALF_D - 0.5, HALF_W * 2 + 2, 30, 1, 'rock', { noStand: true, hidden: true });
  k.box(0, 0, HALF_D + 0.5, HALF_W * 2 + 2, 30, 1, 'rock', { noStand: true, hidden: true });
  k.box(-HALF_W - 0.5, 0, 0, 1, 30, HALF_D * 2, 'rock', { noStand: true, hidden: true });
  k.box(HALF_W + 0.5, 0, 0, 1, 30, HALF_D * 2, 'rock', { noStand: true, hidden: true });

  // A box standing on the slope: its base sinks into the lowest corner.
  const standing = (x, z, w, h, d, mat, opts) => {
    let low = Infinity;
    for (const dx of [-w / 2, 0, w / 2]) for (const dz of [-d / 2, 0, d / 2]) low = Math.min(low, ground(x + dx, z + dz));
    k.box(x, low - 0.3, z, w, ground(x, z) + h - low + 0.3, d, mat, opts);
  };

  // Places already taken, so that cover does not grow out of walls.
  const taken = [];
  const claim = (x, z, r) => {
    taken.push([x, z, r], [-x, -z, r]);
  };
  const free = (x, z, r) => Math.abs(x) < HALF_W - r && Math.abs(z) < HALF_D - r
    && taken.every(([tx, tz, tr]) => Math.hypot(x - tx, z - tz) >= r + tr);

  // A one-room house on level ground: doors on two sides, windows on the others,
  // and on some a flat roof with stairs up to it.
  const house = (x, z, w, d, stairs) => {
    const y = ground(x, z);
    const h = 3;
    const door = (len) => ({ at: len / 2 + rng.range(-1, 1), width: 1.9, top: 2.5 });
    const window = (len) => ({ at: len * 0.5, width: 1.6, sill: 1.05, top: 2.2 });
    const alongX = rng.chance(0.5);
    const mat = biome.wall;
    k.wall(x - w / 2, z - d / 2, x + w / 2, z - d / 2, h, mat, [alongX ? door(w) : window(w)], 0.35, y);
    k.wall(x - w / 2, z + d / 2, x + w / 2, z + d / 2, h, mat, [alongX ? door(w) : window(w)], 0.35, y);
    k.wall(x - w / 2, z - d / 2, x - w / 2, z + d / 2, h, mat, [alongX ? window(d) : door(d)], 0.35, y);
    k.wall(x + w / 2, z - d / 2, x + w / 2, z + d / 2, h, mat, [alongX ? window(d) : door(d)], 0.35, y);
    k.box(x, y + h, z, w + 0.5, 0.25, d + 0.5, 'concrete');
    if (stairs) {
      const height = h + 0.25;
      const run = Math.ceil(height / 0.3) * 0.42;
      k.stairs(x - run / 2, z + d / 2 + 1.1, '+x', 1.5, height, 'stone', y);
      for (const dx of [-w / 2 + 0.2, w / 2 - 0.2]) k.box(x + dx, y + h + 0.25, z, 0.3, 0.8, d, mat);
    }
  };

  const tree = (x, z) => {
    const y = ground(x, z);
    const tall = rng.range(5, 8.5);
    k.box(x, y - 0.3, z, 0.55, tall * 0.6, 0.55, 'wood', { hidden: true });
    k.deco('tree', x, y, z, { h: tall, turn: rng() * 6, snow: id === 'tundra', dry: id === 'dunes' });
  };

  const rocks = (x, z, big = rng.range(2, 4.5)) => {
    standing(x, z, big, rng.range(1.4, 3), big * rng.range(0.7, 1.1), biome.rock, { shape: 'rock' });
    for (let i = rng.int(3); i > 0; i--) {
      const s = rng.range(0.8, 1.8);
      const a = rng() * Math.PI * 2;
      standing(x + Math.cos(a) * big * 0.75, z + Math.sin(a) * big * 0.75, s, rng.range(0.7, 1.3), s, biome.rock, { shape: 'rock' });
    }
  };

  const ruin = (x, z) => {
    const len = 3 + rng.int(3) * 1.5;
    const side = rng.chance(0.5) ? 1 : -1;
    for (let u = -len / 2; u < len / 2; u += 1.5) standing(x + u + 0.75, z, 1.5, rng.range(1.15, 2.6), 0.45, biome.wall);
    for (let v = 0.75; v < 3; v += 1.5) standing(x + side * (len / 2 - 0.25), z + side * v, 0.45, rng.range(0.9, 2.2), 1.5, biome.wall);
  };

  const crates = (x, z) => {
    standing(x, z, 1.15, 1.15, 1.15, 'wood');
    standing(x + 1.2, z + 0.1, 1.15, 1.15, 1.15, rng.chance(0.4) ? 'crateMetal' : 'wood');
    if (rng.chance(0.5)) standing(x + 0.6, z - 1.2, 0.7, 1.1, 0.7, 'barrel', { shape: 'cylinder' });
  };

  const container = (x, z) => {
    const alongX = rng.chance(0.5);
    standing(x, z, alongX ? 6 : 2.5, 2.6, alongX ? 2.5 : 6, rng.pick(['containerOrange', 'containerBlue', 'containerRed', 'containerGreen']));
  };

  // The spawn grounds and the routes out of them stay clear.
  claim(0, 106, 22);

  k.sym(() => {
    // The village: half its houses, mirrored into a ring round the square.
    for (const [x, z, w, d, stairs] of [[-15, 11, 8, 7, true], [0, 17, 10, 7, false], [15, 12, 7, 8, false], [-17, -3, 7, 6, false]]) {
      house(x, z, w, d, stairs);
      claim(x, z, Math.max(w, d) * 0.75);
    }
    for (const [x, z] of [[-7, 5], [8, 6], [-9, 20], [9, 21], [-23, 8], [24, 5]]) {
      (rng.chance(0.6) ? crates : ruin)(x, z);
      claim(x, z, 2.5);
    }
    standing(-3.5, 3.5, 2.6, 1.15, 0.6, biome.wall);
    standing(4.5, 9, 0.6, 1.15, 2.6, biome.wall);

    // One outpost here, its twin opposite: a broken wall round a yard.
    const ox = 58;
    for (const [x, z, w, d] of [[ox - 7, -11, 8, 0.5], [ox + 7, -11, 6, 0.5], [ox - 6, 11, 7, 0.5], [ox + 8, 11, 6, 0.5], [ox - 12, -5, 0.5, 8], [ox - 12, 7, 0.5, 5], [ox + 12, 0, 0.5, 11]]) {
      standing(x, z, w, 2.4, d, biome.wall);
    }
    standing(ox - 5, -5, 6, 2.6, 2.5, 'containerBlue');
    standing(ox + 6, 6, 2.5, 2.6, 6, 'containerOrange');
    crates(ox + 4, -5);
    crates(ox - 6, 5);
    // Its watchtower.
    const ty = ground(ox + 8, -6);
    for (const dx of [-1.5, 1.5]) for (const dz of [-1.5, 1.5]) k.box(ox + 8 + dx, ty, -6 + dz, 0.3, 2.9, 0.3, 'wood');
    k.box(ox + 8, ty + 2.9, -6, 3.6, 0.2, 3.6, 'wood');
    k.box(ox + 8, ty + 3.1, -7.7, 3.6, 0.9, 0.2, 'wood');
    k.box(ox + 9.7, ty + 3.1, -6, 0.2, 0.9, 3.6, 'wood');
    k.stairs(ox + 1.9, -6, '+x', 1.4, 3.1, 'wood', ty);
    claim(ox, 0, 16);

    // Two farms on this side.
    for (const [fx, fz] of [[46, 56], [-46, 52]]) {
      house(fx - 4, fz - 2, 8, 7, true);
      house(fx + 6, fz + 4, 6, 6, false);
      for (let i = -2; i <= 2; i++) standing(fx + i * 3.4, fz - 10, 2.4, 1.15, 0.5, biome.wall);
      crates(fx + 6, fz - 5);
      container(fx - 9, fz + 8);
      claim(fx, fz, 14);
    }

    // Screens in front of the spawn ground.
    for (const x of [-30, -16, -2, 12, 26]) rocks(x + rng.range(-2, 2), 88 + rng.range(-2, 2), rng.range(3.5, 5));

    // Woods.
    for (const [wx, wz, r] of [[-64, 30, 17], [66, 34, 15], [-30, 74, 11], [24, 40, 10], [-74, 84, 14], [68, 88, 13], [-36, 20, 9]]) {
      const count = Math.round(r * r * 0.11 * WOODS[id]);
      for (let i = 0; i < count; i++) {
        const a = rng() * Math.PI * 2;
        const d = Math.sqrt(rng()) * r;
        const x = wx + Math.cos(a) * d;
        const z = wz + Math.sin(a) * d;
        if (!free(x, z, 1.3)) continue;
        tree(x, z);
        claim(x, z, 1.3);
      }
    }

    // Cover everywhere else, one piece to each patch of ground.
    for (let gz = 7; gz < 98; gz += 13) {
      for (let gx = -82; gx <= 82; gx += 13) {
        const x = gx + rng.range(-4.5, 4.5);
        const z = gz + rng.range(-4.5, 4.5);
        if (rng.chance(0.12) || !free(x, z, 4)) continue;
        const roll = rng();
        if (roll < 0.38) rocks(x, z);
        else if (roll < 0.6) ruin(x, z);
        else if (roll < 0.74) crates(x, z);
        else if (roll < 0.83) container(x, z);
        else for (let i = 0; i < 3; i++) tree(x + rng.range(-2.5, 2.5), z + rng.range(-2.5, 2.5));
        claim(x, z, 4);
        k.hotspot(x + rng.pick([-4, 4]), z + rng.range(-2, 2));
      }
    }

    // Where the squads start: room for fifty in ranks.
    for (const z of [101, 104.5, 108, 111.5]) {
      for (let x = -19.5; x <= 20; x += 3) k.spawn(x, z, 0, ground(x, z));
    }
  });

  // Forward points a squad mate can come back at.
  for (const [x, z] of [[0, 62], [-26, 44], [30, 60], [-62, 50], [62, 58], [-30, 22], [34, 24], [0, 34]]) {
    for (const [dx, dz] of [[0, 0], [2.5, 1], [-2.5, -1]]) {
      k.map.rally[0].push({ x: x + dx, y: ground(x + dx, z + dz), z: z + dz, yaw: 0 });
      k.map.rally[1].push({ x: -x - dx, y: ground(-x - dx, -z - dz), z: -z - dz, yaw: Math.PI });
    }
  }
  for (const p of k.map.hotspots) p.y = ground(p.x, p.z);
  for (const [x, z] of [[-20, 40], [20, -40], [-58, 0], [58, 0], [0, 24], [0, -24], [0, 0]]) k.map.hotspots.push({ x, y: ground(x, z), z });
  // The middle of the field, where the fighting is meant to be.
  k.map.core = k.map.hotspots.filter((p) => Math.abs(p.z) < 45 && Math.abs(p.x) < 66);

  k.zone('A', -58, 0, 6, ground(-58, 0));
  k.zone('B', 0, 0, 6, ground(0, 0));
  k.zone('C', 58, 0, 6, ground(58, 0));
  for (const [x, z] of [[0, 0], [-30, -30], [30, 30], [-58, 0], [58, 0]]) k.hill(x, z, 7, ground(x, z));
  return k.map;
}

export function generateOpenWorld(seed = 1, biomeId = null) {
  const map = layout(seed >>> 0, biomeId);
  map.id = `openworld-${seed}${biomeId ? `-${biomeId}` : ''}`;
  return map;
}
