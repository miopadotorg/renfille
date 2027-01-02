// A whole district from one seed: a village in the middle, walled outposts,
// farms, woods, rocks and ruins across 230 x 300 m of rolling ground, for up to
// 250 a side. The two halves are the same turned 180°.
import { createMap } from '../mapkit.js';
import { Terrain, makeNoise, levelGround } from '../terrain.js';
import { makeRng } from '../../core/math.js';
import { BIOMES } from './wildlands.js';

const HALF_W = 115;
const HALF_D = 150;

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
const FLATS = [[0, 0, 27], [0, 134, 44], [74, 0, 15], [58, 70, 15], [-58, 66, 15], [30, 38, 14]];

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
  // One half is worked out and the other is its mirror image.
  const last = heights.length - 1;
  for (let iz = 0; iz * 2 < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const i = iz * cols + ix;
      if (i > last - i) break;
      const x = ix - HALF_W;
      const z = iz - HALF_D;
      let h = Math.max(0, shape(x, z));
      for (const [fx, fz, r, level] of flats) {
        if (Math.abs(x - fx) >= r + 12 || Math.abs(z - fz) >= r + 12) continue;
        const d = Math.hypot(x - fx, z - fz);
        if (d < r + 12) h += (level - h) * (1 - smooth(r, r + 12, d));
      }
      heights[i] = heights[last - i] = h;
    }
  }
  levelGround(heights, cols, rows, flats, 0.4);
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
    maxTeam: 250,
    navCell: 1.2,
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
    const low = terrain.lowestUnder(x, z, w, d);
    k.box(x, low - 0.3, z, w, ground(x, z) + h - low + 0.3, d, mat, opts);
  };

  // Places already taken, so that cover does not grow out of walls.
  const taken = [];
  const claim = (x, z, r) => {
    taken.push([x, z, r], [-x, -z, r]);
  };
  const free = (x, z, r) => Math.abs(x) < HALF_W - r && Math.abs(z) < HALF_D - r
    && taken.every(([tx, tz, tr]) => Math.hypot(x - tx, z - tz) >= r + tr);

  // A one-room house on level ground, with its walls set into the earth. The two
  // doors face each other but are set apart, so that there is no straight view
  // from one through the other, and the other sides have a window each. Some have
  // a flat roof to fight from, with stairs up the side that has no openings.
  const SINK = 0.3;
  const house = (x, z, w, d, stairs) => {
    const y = ground(x, z);
    const h = 3;
    const mat = biome.wall;
    const turn = rng.chance(0.5);
    const door = (len, far) => [{ at: len * (far ? 0.7 : 0.3), width: 2, top: 2.5 }];
    const window = (len) => [{ at: len / 2 + rng.range(-0.4, 0.4), width: 1.4, sill: 1.05, top: 2.1 }];
    const through = stairs || rng.chance(0.5);
    k.room(x, z, w, d, h, mat, through
      ? { west: door(d, turn), east: door(d, !turn), north: window(w), south: stairs ? [] : window(w) }
      : { north: door(w, turn), south: door(w, !turn), west: window(d), east: window(d) }, 0.35, y, SINK);
    const face = d / 2 + 0.175;
    if (!stairs) {
      k.box(x, y + h, z, w + 0.5, 0.25, d + 0.5, 'concrete');
      return;
    }
    // The roof stops at the wall on the side the stairs climb.
    k.box(x, y + h, z - 0.0375, w + 0.5, 0.25, face * 2 + 0.075, 'concrete');
    const height = h + 0.25;
    const run = Math.ceil(height / 0.3) * 0.42;
    const landing = 1.3;
    const from = x - (run + landing) / 2;
    k.stairs(from, z + face + 0.8, '+x', 1.6, height, 'stone', y, SINK);
    k.box(from + run + landing / 2, y - SINK, z + face + 0.8, landing, height + SINK, 1.6, 'stone');
    for (const dx of [-w / 2 + 0.2, w / 2 - 0.2]) k.box(x + dx, y + h + 0.25, z, 0.3, 0.8, d, mat);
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
  claim(0, 140, 44);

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
    const ox = 74;
    for (const [x, z, w, d] of [[ox - 7, -11, 8, 0.5], [ox + 7, -11, 6, 0.5], [ox - 6, 11, 7, 0.5], [ox + 8, 11, 6, 0.5], [ox - 12, -5, 0.5, 8], [ox - 12, 7, 0.5, 5], [ox + 12, 0, 0.5, 11]]) {
      standing(x, z, w, 2.4, d, biome.wall);
    }
    standing(ox - 5, -5, 6, 2.6, 2.5, 'containerBlue');
    standing(ox + 6, 6, 2.5, 2.6, 6, 'containerOrange');
    crates(ox - 1, 6);
    crates(ox - 6, 5);
    // Its watchtower.
    const ty = ground(ox + 8, -6);
    for (const dx of [-1.5, 1.5]) for (const dz of [-1.5, 1.5]) k.box(ox + 8 + dx, ty - SINK, -6 + dz, 0.3, 2.9 + SINK, 0.3, 'wood');
    k.box(ox + 8, ty + 2.9, -6, 3.6, 0.2, 3.6, 'wood');
    k.box(ox + 8, ty + 3.1, -7.7, 3.6, 0.9, 0.2, 'wood');
    k.box(ox + 9.7, ty + 3.1, -6, 0.2, 0.9, 3.6, 'wood');
    k.stairs(ox + 1.9, -6, '+x', 1.4, 3.1, 'wood', ty, SINK);
    claim(ox, 0, 16);

    // Two farms on this side.
    for (const [fx, fz] of [[58, 70], [-58, 66]]) {
      house(fx - 4, fz - 2, 8, 7, true);
      house(fx + 6, fz + 4, 6, 6, false);
      for (let i = -2; i <= 2; i++) standing(fx + i * 3.4, fz - 10, 2.4, 1.15, 0.5, biome.wall);
      crates(fx + 6, fz - 5);
      container(fx - 9, fz + 8);
      claim(fx, fz, 14);
    }

    // A hamlet on the way out from the village.
    for (const [x, z, w, d, stairs] of [[25, 36, 8, 7, true], [36, 42, 6, 6, false]]) {
      house(x, z, w, d, stairs);
      claim(x, z, 6);
    }

    // Screens in front of the spawn ground.
    for (const sx of [-52, -38, -24, -10, 4, 18, 32, 46]) {
      const x = sx + rng.range(-2, 2);
      const z = 108 + rng.range(-2, 2);
      rocks(x, z, rng.range(3.5, 5));
      claim(x, z, 4.5);
    }

    // Woods.
    for (const [wx, wz, r] of [[-82, 38, 20], [86, 42, 18], [-32, 92, 13], [40, 92, 11], [-94, 104, 17], [90, 112, 16], [-42, 24, 10], [4, 60, 9], [-96, -12, 13]]) {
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
    for (let gz = 7; gz < HALF_D - 22; gz += 13) {
      for (let gx = -HALF_W + 8; gx <= HALF_W - 8; gx += 13) {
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

    // Where the squads start: room for 250 in ranks.
    for (const z of [121, 124.5, 128, 131.5, 135, 138.5, 142, 145.5]) {
      for (let x = -48; x <= 48; x += 3) k.spawn(x, z, 0, ground(x, z));
    }
  });

  // Forward points a squad mate can come back at.
  for (const [x, z] of [[0, 78], [-32, 56], [38, 74], [-78, 64], [78, 74], [-38, 28], [44, 24], [0, 40]]) {
    for (const [dx, dz] of [[0, 0], [2.5, 1], [-2.5, -1]]) {
      k.map.rally[0].push({ x: x + dx, y: ground(x + dx, z + dz), z: z + dz, yaw: 0 });
      k.map.rally[1].push({ x: -x - dx, y: ground(-x - dx, -z - dz), z: -z - dz, yaw: Math.PI });
    }
  }
  for (const p of k.map.hotspots) p.y = ground(p.x, p.z);
  for (const [x, z] of [[-24, 50], [24, -50], [-74, 0], [74, 0], [0, 24], [0, -24], [0, 0]]) k.map.hotspots.push({ x, y: ground(x, z), z });
  // The middle of the field, where the fighting is meant to be.
  k.map.core = k.map.hotspots.filter((p) => Math.abs(p.z) < 58 && Math.abs(p.x) < 84);

  k.zone('A', -74, 0, 7, ground(-74, 0));
  k.zone('B', 0, 0, 7, ground(0, 0));
  k.zone('C', 74, 0, 7, ground(74, 0));
  for (const [x, z] of [[0, 0], [-38, -38], [38, 38], [-74, 0], [74, 0]]) k.hill(x, z, 8, ground(x, z));
  return k.map;
}

export function generateOpenWorld(seed = 1, biomeId = null) {
  const map = layout(seed >>> 0, biomeId);
  map.id = `openworld-${seed}${biomeId ? `-${biomeId}` : ''}`;
  return map;
}
