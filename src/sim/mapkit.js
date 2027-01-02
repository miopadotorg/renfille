// Builder used by the map files. Boxes are given as centre (x, z), bottom y and
// size (w, h, d). Anything added inside `sym` is also mirrored through the map
// centre (180° turn) so both teams get the same layout.

export function createMap(meta) {
  const map = {
    ...meta,
    boxes: [],
    decor: [],
    lights: [],
    spawns: [[], []],
    zones: [],
    hills: [],
    hotspots: [],
  };
  let mirrored = false;

  const flips = (fn) => {
    fn(1);
    if (mirrored) fn(-1);
  };

  const kit = {
    map,

    sym(fn) {
      mirrored = true;
      fn();
      mirrored = false;
    },

    box(x, y, z, w, h, d, mat = 'concrete', opts = {}) {
      flips((s) => {
        map.boxes.push({
          x0: x * s - w / 2,
          x1: x * s + w / 2,
          y0: y,
          y1: y + h,
          z0: z * s - d / 2,
          z1: z * s + d / 2,
          mat,
          ...opts,
        });
      });
    },

    // Axis-aligned wall from (x1,z1) to (x2,z2). Openings are
    // {at, width, sill, top}: `at` is the distance along the wall. `sink` takes
    // the foot of the wall that far into the ground.
    wall(x1, z1, x2, z2, h, mat, openings = [], thick = 0.35, y = 0, sink = 0) {
      const alongX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
      const a = alongX ? Math.min(x1, x2) : Math.min(z1, z2);
      const b = alongX ? Math.max(x1, x2) : Math.max(z1, z2);
      const piece = (from, to, py, ph) => {
        if (to - from < 0.01 || ph < 0.01) return;
        if (py === y) {
          py -= sink;
          ph += sink;
        }
        const mid = (from + to) / 2;
        if (alongX) kit.box(mid, py, z1, to - from, ph, thick, mat);
        else kit.box(x1, py, mid, thick, ph, to - from, mat);
      };
      let cursor = a;
      for (const o of [...openings].sort((p, q) => p.at - q.at)) {
        const from = a + o.at - o.width / 2;
        const to = a + o.at + o.width / 2;
        const sill = o.sill ?? 0;
        const top = o.top ?? 2.4;
        piece(cursor, from, y, h);
        piece(from, to, y, sill);
        piece(from, to, y + top, h - top);
        cursor = to;
      }
      piece(cursor, b, y, h);
    },

    // Four walls round (x, z), w by d between their centre lines. The long
    // corners belong to the north and south walls and the others butt against
    // them, so the outside is flush and nothing overlaps. Openings are measured
    // from the centre line of the corner.
    room(x, z, w, d, h, mat, { north = [], south = [], west = [], east = [] } = {}, thick = 0.35, y = 0, sink = 0) {
      const t = thick / 2;
      const shift = (list, by) => list.map((o) => ({ ...o, at: o.at + by }));
      for (const [side, list] of [[-1, north], [1, south]]) {
        kit.wall(x - w / 2 - t, z + (side * d) / 2, x + w / 2 + t, z + (side * d) / 2, h, mat, shift(list, t), thick, y, sink);
      }
      for (const [side, list] of [[-1, west], [1, east]]) {
        kit.wall(x + (side * w) / 2, z - d / 2 + t, x + (side * w) / 2, z + d / 2 - t, h, mat, shift(list, -t), thick, y, sink);
      }
    },

    // Steps climbing from (x, z) towards dir ('+x', '-x', '+z', '-z').
    stairs(x, z, dir, width, height, mat = 'metal', y = 0, sink = 0) {
      const steps = Math.ceil(height / 0.3);
      const rise = height / steps;
      const run = 0.42;
      const sx = dir === '+x' ? 1 : dir === '-x' ? -1 : 0;
      const sz = dir === '+z' ? 1 : dir === '-z' ? -1 : 0;
      for (let i = 0; i < steps; i++) {
        const off = run * (i + 0.5);
        kit.box(x + sx * off, y - sink, z + sz * off, sx ? run : width, rise * (i + 1) + sink, sz ? run : width, mat);
      }
      return steps * run;
    },

    crate(x, z, size = 1.1, y = 0, mat = 'wood') {
      kit.box(x, y, z, size, size, size, mat);
    },

    // Shipping container, 6 x 2.6 x 2.5 m.
    container(x, z, axis, mat, y = 0) {
      kit.box(x, y, z, axis === 'x' ? 6 : 2.5, 2.6, axis === 'x' ? 2.5 : 6, mat);
    },

    barrel(x, z, y = 0, mat = 'barrel') {
      kit.box(x, y, z, 0.7, 1.1, 0.7, mat, { shape: 'cylinder' });
    },

    // Visual only.
    deco(type, x, y, z, props = {}) {
      flips((s) => {
        map.decor.push({ type, x: x * s, y, z: z * s, flip: s, ...props });
      });
    },

    light(x, y, z, color, intensity = 12, range = 12) {
      flips((s) => map.lights.push({ x: x * s, y, z: z * s, color, intensity, range }));
    },

    // Team 0 spawns as given, team 1 mirrored.
    spawn(x, z, yaw, y = 0) {
      map.spawns[0].push({ x, y, z, yaw });
      map.spawns[1].push({ x: -x, y, z: -z, yaw: yaw + Math.PI });
    },

    zone(name, x, z, r = 3, y = 0) {
      map.zones.push({ name, x, y, z, r });
    },

    hill(x, z, r = 3.5, y = 0) {
      map.hills.push({ x, y, z, r });
    },

    hotspot(x, z, y = 0) {
      flips((s) => map.hotspots.push({ x: x * s, y, z: z * s }));
    },

    // Outer walls just inside the playable area.
    perimeter(h, mat) {
      const { halfW, halfD } = map;
      kit.box(0, 0, -halfD - 0.5, halfW * 2 + 2, h, 1, mat, { noStand: true });
      kit.box(0, 0, halfD + 0.5, halfW * 2 + 2, h, 1, mat, { noStand: true });
      kit.box(-halfW - 0.5, 0, 0, 1, h, halfD * 2, mat, { noStand: true });
      kit.box(halfW + 0.5, 0, 0, 1, h, halfD * 2, mat, { noStand: true });
    },
  };
  return kit;
}
