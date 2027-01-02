// Procedural arenas. A seed picks a theme, a centrepiece and a module for every
// block of the map; the other half is the same turned 180°, so both squads get
// identical ground. Layouts whose spawns or objectives are not connected are
// thrown away and rolled again.
import { createMap } from '../mapkit.js';
import { World } from '../world.js';
import { NavGrid } from '../nav.js';
import { makeRng } from '../../core/math.js';

const HALF_W = 22;
const HALF_D = 28;

const THEMES = {
  dusk: {
    names: ['Ironside', 'Slagworks', 'Cinder Yard', 'Rivet Row', 'Kiln Gate', 'Anvil Court'],
    theme: {
      sky: ['#1b2338', '#a4516a', '#ffb070'], fog: '#6d4a55', fogNear: 35, fogFar: 110,
      sun: { color: '#ffb487', intensity: 2.6, dir: [-0.5, 0.55, 0.65] },
      ambient: { sky: '#a9b0e0', ground: '#7a5a46', intensity: 1.6 },
      ground: 'asphalt', dust: '#c9a58a', horizon: 'industry', photoSky: 'dusk2', particles: 'embers',
    },
    edge: 'brick', wall: 'metalwall', deck: 'concrete', roof: 'metal', cover: 'concrete', trim: 'hazard',
    stairs: 'metal', containers: ['containerRed', 'containerBlue', 'containerGreen'], post: 'rust', barrel: 'barrel',
    lamp: '#ff9a50',
  },
  noon: {
    names: ['Sunbaked', 'Caravan Cross', 'Terracotta', 'Olive Quarter', 'Dyer\u2019s Lane', 'Old Wharf'],
    theme: {
      sky: ['#2f6fc4', '#8ec3ee', '#f3ead2'], fog: '#dcd0b4', fogNear: 50, fogFar: 140,
      sun: { color: '#fff1d0', intensity: 2.9, dir: [0.45, 0.8, 0.35] },
      ambient: { sky: '#bcd8f5', ground: '#b09468', intensity: 1.15 },
      ground: 'cobble', dust: '#e0caa0', horizon: 'town', photoSky: 'noon2', particles: 'dust',
    },
    edge: 'plaster', wall: 'plasterWarm', deck: 'stone', roof: 'roof', cover: 'stone', trim: 'wood',
    stairs: 'stone', containers: ['containerOrange', 'containerBlue', 'clay'], post: 'stone', barrel: 'clay',
    lamp: '#ffcf8a',
  },
  snow: {
    names: ['Frostline', 'Glacier Post', 'Deep Winter', 'Ice Station', 'North Relay', 'Pale Ridge'],
    theme: {
      sky: ['#5a7796', '#a9bdd0', '#e9eef2'], fog: '#c3cfd9', fogNear: 28, fogFar: 105,
      sun: { color: '#e6f0ff', intensity: 2.2, dir: [0.6, 0.5, -0.4] },
      ambient: { sky: '#d5e4f5', ground: '#8795a8', intensity: 1.35 },
      ground: 'snow', dust: '#eef3f8', horizon: 'mountains', photoSky: 'snow', snowfall: true,
    },
    edge: 'concrete', wall: 'hut', deck: 'concrete', roof: 'metal', cover: 'concrete', trim: 'hazard',
    stairs: 'metal', containers: ['containerOrange', 'containerBlue', 'containerRed'], post: 'metal', barrel: 'barrel',
    lamp: '#ffd7a8',
  },
  night: {
    names: ['Neon Docks', 'Blackwater', 'Night Shift', 'Vantage Point', 'Midnight Freight', 'Undercity'],
    theme: {
      sky: ['#05070f', '#141b3a', '#3a2a5c'], fog: '#1a1c33', fogNear: 30, fogFar: 100,
      sun: { color: '#a8bcff', intensity: 2.1, dir: [0.35, 0.7, -0.45] },
      ambient: { sky: '#8b9ae6', ground: '#54446e', intensity: 2.6 },
      ground: 'asphalt', dust: '#8a90b0', horizon: 'city', photoSky: 'night', rain: true, night: true,
    },
    edge: 'concrete', wall: 'metalwall', deck: 'concrete', roof: 'metal', cover: 'concrete', trim: 'hazard',
    stairs: 'metal', containers: ['containerBlue', 'containerGreen', 'containerRed'], post: 'rust', barrel: 'barrel',
    lamp: '#4fd8ff',
  },
};
export const THEME_IDS = Object.keys(THEMES);

// Every module is placed in a block centred on (x, z) that is `w` wide and 7
// deep, and returns open spots on its ground for bots to visit.
const MODULES = {
  house(k, t, rng, x, z, w) {
    const dir = x < 0 ? 1 : x > 0 ? -1 : rng.chance(0.5) ? 1 : -1;
    const hx = x - dir * Math.min(2.4, (w - 8) / 2);
    const x0 = hx - 3.5;
    const x1 = hx + 3.5;
    const z0 = z - 2.8;
    const z1 = z + 2.8;
    const window = (at) => ({ at, width: 1.4, sill: 1.1, top: 2.1 });
    const door = (at) => ({ at, width: 1.8 });
    const faces = rng.chance(0.5);
    // The stairs run up one side, over its only wall without an opening; the
    // other side gets the door.
    const side1 = [door(rng.range(1.8, 3.8))];
    k.room(hx, z, 7, 5.6, 2.5, t.wall, {
      north: faces ? [door(2), window(5)] : [window(2), door(5)],
      south: faces ? [window(2), door(5)] : [door(2), window(5)],
      west: dir > 0 ? side1 : [],
      east: dir > 0 ? [] : side1,
    });
    k.box(hx, 2.5, z, 7.35, 0.3, 5.95, t.roof);
    k.box(hx, 2.8, z0, 7, 0.95, 0.3, t.trim);
    k.box(hx, 2.8, z1, 7, 0.95, 0.3, t.trim);
    k.box(dir > 0 ? x0 : x1, 2.8, z, 0.3, 0.95, 5.3, t.trim);
    const side = dir > 0 ? x1 : x0;
    k.box(side, 2.8, z - 2.05, 0.3, 0.95, 1.5, t.trim);
    k.box(side, 2.8, z + 2.05, 0.3, 0.95, 1.5, t.trim);
    k.stairs(side + dir * (0.175 + 4.2), z, dir > 0 ? '-x' : '+x', 2.2, 2.8, t.stairs);
    k.crate(hx + rng.range(-1.6, 1.6), z + (faces ? -1.6 : 1.6), 0.9);
    k.light(hx, 2.1, z, t.lamp, 8, 8);
    k.deco('lamp', hx, 2.45, z);
    return [[hx, z], [hx - 4.8 * dir, z], [hx, z0 - 1], [hx, z1 + 1]];
  },

  containers(k, t, rng, x, z, w) {
    const mat = () => rng.pick(t.containers);
    const off = Math.min(3.4, w / 2 - 3.2);
    const flip = rng.chance(0.5) ? 1 : -1;
    if (rng.chance(0.5)) {
      k.container(x - off, z - 1.7 * flip, 'x', mat());
      k.container(x + off, z + 1.7 * flip, 'x', mat());
      if (rng.chance(0.5)) k.container(x - off, z - 1.7 * flip, 'x', mat(), 2.6);
      k.barrel(x + off, z - 1.8 * flip, 0, t.barrel);
      return [[x, z], [x - off, z + 1.7 * flip], [x + off, z - 0.4 * flip]];
    }
    k.container(x - 1.6, z - 2 * flip, 'x', mat());
    k.container(x + 3.6, z, 'z', mat());
    if (rng.chance(0.5)) k.container(x + 3.6, z, 'z', mat(), 2.6);
    k.crate(x - 2.8, z + 1.7 * flip, 1.15);
    return [[x - 0.5, z + flip], [x + 0.6, z], [x - 4.8, z]];
  },

  crates(k, t, rng, x, z, w) {
    const half = w / 2 - 2.4;
    for (const side of [-1, 1]) {
      const cx = x + side * rng.range(half * 0.45, half);
      const cz = z + rng.range(-1.6, 1.6);
      k.crate(cx, cz, 1.2);
      k.crate(cx + 1.22, cz, 1.2);
      if (rng.chance(0.6)) k.crate(cx + 0.6, cz, 0.9, 1.2);
    }
    const bz = z + (rng.chance(0.5) ? -2.4 : 2.4);
    k.barrel(x - 0.4, bz, 0, t.barrel);
    k.barrel(x + 0.45, bz + 0.15, 0, t.barrel);
    return [[x, z], [x - half, z + 2.4], [x + half, z - 2.4]];
  },

  screens(k, t, rng, x, z, w) {
    const len = Math.min(6.5, w - 5);
    const flip = rng.chance(0.5) ? 1 : -1;
    k.wall(x - len / 2, z - 1.6 * flip, x + len / 2, z - 1.6 * flip, 2.6, t.wall, [{ at: len * rng.range(0.3, 0.7), width: 1.5, sill: 1.15, top: 2 }]);
    k.wall(x + (len / 2 + 1.7) * flip, z - 1, x + (len / 2 + 1.7) * flip, z + 3, 2.6, t.wall, [{ at: 2, width: 1.1, sill: 1.15, top: 2 }]);
    k.box(x - 2 * flip, 0, z + 1.8 * flip, 2.4, 1.1, 0.6, t.cover);
    k.crate(x - (len / 2 + 0.6) * flip, z + 0.8, 1);
    return [[x, z], [x, z - 3.2 * flip], [x + 2 * flip, z + 2.2 * flip]];
  },

  ruin(k, t, rng, x, z, w) {
    const half = Math.min(4.5, w / 2 - 1.8);
    const flip = rng.chance(0.5) ? 1 : -1;
    const back = z - 2.5 * flip;
    const front = z + 2.5 * flip;
    k.wall(x - half, back, x + half * 0.4, back, 2.6, t.wall, [{ at: half * 0.7, width: 1.8 }]);
    k.wall(x - half, Math.min(back, front), x - half, Math.max(back, front), 2.6, t.wall, [{ at: 2.5, width: 1.4, sill: 1.1, top: 2 }]);
    k.wall(x, front, x + half, front, 1.15, t.cover);
    k.box(x + half, 0, z - 0.6 * flip, 0.6, 1.9, 2, t.post);
    k.crate(x - half + 1, back + 1.1 * flip, 1);
    return [[x - 1, z], [x + 1.5, z - 1.2 * flip], [x - half + 1.2, front]];
  },

  platform(k, t, rng, x, z, w) {
    const dir = x > 0 ? -1 : 1;
    const deck = Math.min(5, w - 6);
    k.box(x, 0, z, deck, 1.2, 4, t.deck);
    k.stairs(x + dir * (deck / 2 + 1.68), z, dir > 0 ? '-x' : '+x', 2, 1.2, t.stairs);
    k.crate(x - dir * (deck / 2 - 0.7), z - 1.2, 0.9, 1.2);
    k.box(x, 1.2, z + 1.82, deck - 1, 0.85, 0.3, t.trim);
    k.box(x - dir * (deck / 2 + 1.6), 0, z + rng.range(-1.5, 1.5), 0.6, 1.15, 2.2, t.cover);
    return [[x - dir * (deck / 2 + 0.7), z], [x, z - 3], [x, z + 3]];
  },

  barriers(k, t, rng, x, z, w) {
    const half = w / 2 - 2;
    const flip = rng.chance(0.5) ? 1 : -1;
    k.box(x - half * 0.7, 0, z - 1.5 * flip, 3, 1.1, 0.6, t.cover);
    k.box(x, 0, z + 1.4 * flip, 0.6, 1.15, 2.8, t.cover);
    k.box(x + half * 0.7, 0, z - 0.4 * flip, 3, 1.1, 0.6, t.cover);
    k.box(x + half * 0.25, 0, z - 2.6 * flip, 1.1, 2.6, 1.1, t.post);
    return [[x - half * 0.7, z], [x + 1.6, z + 1.4 * flip], [x + half * 0.7, z + 1.4]];
  },
};
const MODULE_IDS = Object.keys(MODULES);

// Centrepieces are built once and must be symmetric on their own.
const CENTRES = {
  deck(k, t) {
    k.box(0, 0, 0, 9, 1.5, 7, t.deck);
    k.box(0, 1.5, 0, 2, 2.4, 2, t.post);
    k.sym(() => {
      k.stairs(6.6, 0, '-x', 3, 1.5, t.stairs);
      k.crate(2.9, 2.6, 1, 1.5, 'wood');
      k.box(-2.6, 1.5, 3.2, 2.4, 0.9, 0.35, t.trim);
    });
    return { zone: [0, 2.2, 1.5], hill: [0, 0, 1.5] };
  },
  plaza(k, t) {
    k.box(0, 0, 0, 3.4, 3.2, 3.4, t.post, { shape: 'cylinder', noStand: true });
    k.sym(() => {
      k.box(-4.4, 0, 3.6, 3, 1.15, 0.6, t.cover);
      k.box(4.4, 0, 3.6, 0.6, 1.15, 3, t.cover);
      k.crate(0, 5, 1.1);
    });
    return { zone: [0, 3.2, 0], hill: [0, 3, 0] };
  },
  bunker(k, t) {
    k.sym(() => {
      k.wall(-4.675, 4, 4.675, 4, 2.6, t.wall, [{ at: 2.375, width: 1.9 }, { at: 6.575, width: 1.5, sill: 1.15, top: 2 }]);
      k.wall(4.5, -3.825, 4.5, 3.825, 2.6, t.wall, [{ at: 3.825, width: 2.2 }]);
      k.box(-1.6, 0, 1.4, 1.8, 1.05, 0.6, t.cover);
    });
    k.box(0, 2.6, 0, 9.35, 0.3, 8.35, t.roof, { noStand: true });
    k.light(0, 2.2, 0, t.lamp, 11, 9);
    k.deco('lamp', 0, 2.55, 0);
    return { zone: [0, 0, 0], hill: [0, 0, 0] };
  },
};
const CENTRE_IDS = Object.keys(CENTRES);

// Scenery that never gets in the way.
function dress(k, t, id, rng) {
  const edge = HALF_W - 0.4;
  if (id === 'dusk') {
    k.deco('pipe', -edge, 4.2, 12, { axis: 'z', len: 24, r: 0.25 });
    k.deco('chimney', -18, 0, -HALF_D - 5, { h: 13 });
    k.deco('chimney', 14, 0, HALF_D + 6, { h: 11 });
  } else if (id === 'noon') {
    for (const [x, z] of [[-edge, 20], [edge, 3]]) k.deco('palm', x, 0, z);
    k.deco('banner', rng.range(-6, 6), 4.6, 11.5, { len: 14 });
    k.deco('banner', rng.range(-6, 6), 4.8, 19, { len: 12 });
  } else if (id === 'snow') {
    for (const [x, z] of [[-edge, 24], [edge, 12], [-edge, 6], [edge, -2]]) k.deco('pine', x, 0, z);
    k.deco('antenna', edge, 0, 22, { h: 8 });
  } else {
    k.deco('neon', -edge, 3.2, 10, { text: 'FREIGHT', w: 5, color: '#ff4fd8', axis: 'z' });
    k.deco('neon', edge, 3.6, 4, { text: 'HARBOUR', w: 6, color: '#4fd8ff', axis: 'z' });
    k.deco('neon', 0, 3.4, HALF_D - 0.4, { text: 'NIGHT MARKET', w: 7, color: '#ffd24f', axis: 'x' });
    for (const [x, z, color] of [[-edge, 2, '#4fd8ff'], [edge, 16, '#ff4fd8']]) {
      k.deco('streetlamp', x, 0, z, { color });
      k.light(x - Math.sign(x) * 1.2, 4, z, color, 22, 13);
    }
  }
  for (let i = 0; i < 3; i++) k.deco('puddle', rng.range(-18, 18), 0.01, rng.range(3, 25), { r: rng.range(0.8, 1.6) });
}

function layout(seed, themeId) {
  const rng = makeRng(seed);
  const id = themeId || rng.pick(THEME_IDS);
  const t = THEMES[id];
  const name = rng.pick(t.names);
  const k = createMap({
    id: `random-${seed}`,
    name,
    desc: 'A procedurally generated arena.',
    halfW: HALF_W,
    halfD: HALF_D,
    themeId: id,
    theme: t.theme,
    seed,
  });
  k.perimeter(6, t.edge);
  const centreId = rng.pick(CENTRE_IDS);
  const centre = CENTRES[centreId](k, t);

  const spots = [];
  const picks = [];
  const bag = [];
  const next = () => {
    if (!bag.length) bag.push(...MODULE_IDS);
    return bag.splice(rng.int(bag.length), 1)[0];
  };
  k.sym(() => {
    for (const [x, z, w] of [
      [-14.5, 8, 13.4], [0, 9.4, 13], [14.5, 8, 13.4],
      [-14.5, 15.6, 13.4], [0, 16, 13], [14.5, 15.6, 13.4],
    ]) {
      let kind = next();
      // Two-storey houses are kept off the middle lane.
      if (x === 0 && kind === 'house') kind = next();
      picks.push(kind);
      spots.push(...MODULES[kind](k, t, rng, x, z, w).map(([sx, sz]) => [sx, sz]));
    }
    // Cover along the flanks, where the outer flags sit.
    k.box(-18, 0, 2.4, 2.6, 1.1, 0.6, t.cover);
    k.crate(-11.5, -1.6, 1.15);
    k.barrel(-20.8, 1, 0, t.barrel);

    // Spawn screens.
    k.wall(-14, 20.8, -6, 20.8, 3, t.edge);
    k.wall(-2.5, 20, 4.5, 20, 2.5, t.edge, [{ at: 3.5, width: 1.4, sill: 1.15, top: 1.9 }]);
    k.wall(9, 21, 16, 21, 3, t.edge);
    for (const x of [-16, -10, -4, 1.5, 7.5, 13]) k.spawn(x, 24.5, 0);
    for (const [x, z] of spots) k.hotspot(x, z);
    dress(k, t, id, rng);
  });

  k.zone('A', -15, 0.6, 3);
  k.zone('B', centre.zone[0], centre.zone[1], 2.8, centre.zone[2]);
  k.zone('C', 15, -0.6, 3);
  k.hill(centre.hill[0], centre.hill[1], 4, centre.hill[2]);
  const sideSpot = (index) => spots[index % spots.length];
  for (const [x, z] of [sideSpot(0), sideSpot(8 + rng.int(3))]) {
    k.hill(x, z, 3.5);
    k.hill(-x, -z, 3.5);
  }
  k.map.layout = { centre: centreId, modules: picks };
  return k.map;
}

// The collision world and navigation grid a layout was checked with, kept for the
// match so that they are not built twice.
const checked = new WeakMap();
export const checkedLevel = (map) => checked.get(map);

// Moves objectives onto ground bots can really reach. Returns false if the
// layout is broken.
export function settle(map) {
  const world = new World(map.boxes, map.halfW, map.halfD, map.terrain);
  const nav = new NavGrid(world);
  const snap = (p, limit) => {
    const n = nav.nearest(p, 10);
    if (!n || Math.hypot(n.x - p.x, n.z - p.z) > limit || Math.abs(n.y - p.y) > 0.4) return false;
    p.x = n.x;
    p.y = n.y;
    p.z = n.z;
    return true;
  };
  for (const team of map.spawns) {
    for (const p of team) if (!snap(p, 1.6)) return false;
  }
  for (const z of map.zones) if (!snap(z, 2.4)) return false;
  for (const h of map.hills) if (!snap(h, 2.6)) return false;
  map.hotspots = map.hotspots.filter((p) => snap(p, 2));
  if (map.hotspots.length < 12) return false;
  for (const goal of [...map.zones, ...map.hills, ...map.spawns[1]]) {
    if (!nav.findPath(map.spawns[0][0], goal)) return false;
  }
  checked.set(map, { world, nav });
  return true;
}

export function generateMap(seed = 1, themeId = null) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const map = layout((seed + attempt * 7919) >>> 0, themeId);
    if (!settle(map)) continue;
    map.id = `random-${seed}${themeId ? `-${themeId}` : ''}`;
    map.seed = seed;
    map.attempts = attempt + 1;
    return map;
  }
  throw new Error(`no playable layout for seed ${seed}`);
}
