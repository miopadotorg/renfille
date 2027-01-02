import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim/world.js';
import { NavGrid } from '../src/sim/nav.js';
import { Terrain } from '../src/sim/terrain.js';
import { Match, loadLevel } from '../src/sim/match.js';
import { createMap } from '../src/sim/mapkit.js';
import { generateOpenWorld } from '../src/sim/maps/openworld.js';
import { generateWildlands } from '../src/sim/maps/wildlands.js';
import { makeRng } from '../src/core/math.js';

const box = (x0, y0, z0, x1, y1, z1) => ({ x0, y0, z0, x1, y1, z1, mat: 'concrete' });
// The Open World houses with stairs, and all of them: [x, z, width, depth].
const TALL = [[-15, 11, 8, 7], [54, 68, 8, 7], [-62, 64, 8, 7], [25, 36, 8, 7]];
const HOUSES = [...TALL, [0, 17, 10, 7], [15, 12, 7, 8], [-17, -3, 7, 6], [64, 74, 6, 6], [-52, 70, 6, 6], [36, 42, 6, 6]];
const both = (list) => list.flatMap(([x, z, w, d]) => [[x, z, w, d], [-x, -z, w, d]]);

test('a ray on a crowded map meets the same box as one tried against them all', () => {
  const { map, world } = loadLevel('openworld', 21);
  assert.ok(map.boxes.length > 220, 'large enough to be walked by grid cell');
  const flat = new World(map.boxes, map.halfW, map.halfD);
  const rng = makeRng(77);
  for (let i = 0; i < 8000; i++) {
    const o = [rng.range(-map.halfW, map.halfW), 0, rng.range(-map.halfD, map.halfD)];
    o[1] = world.groundAt(o[0], o[2]) + rng.range(0.1, 5);
    // One in five runs exactly along the grid.
    const a = i % 5 ? rng() * Math.PI * 2 : rng.int(4) * (Math.PI / 2);
    const p = i % 10 ? rng.gauss() * 0.3 : 0;
    const d = [Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)];
    const max = rng.range(1, 120);
    let best = d[1] < 0 ? Math.min(max, -o[1] / d[1]) : max;
    for (const b of map.boxes) {
      let near = -Infinity;
      let far = Infinity;
      for (const [k, lo, hi] of [[0, b.x0, b.x1], [1, b.y0, b.y1], [2, b.z0, b.z1]]) {
        const inv = 1 / (d[k] || 1e-12);
        near = Math.max(near, Math.min((lo - o[k]) * inv, (hi - o[k]) * inv));
        far = Math.min(far, Math.max((lo - o[k]) * inv, (hi - o[k]) * inv));
      }
      if (near <= far && near >= 0 && near < best) best = near;
    }
    const hit = flat.raycast(...o, ...d, max);
    assert.ok(Math.abs((hit ? hit.t : max) - best) < 1e-6, `ray ${i}: ${hit?.t} instead of ${best}`);
  }
});

test('two worlds can share their boxes without hiding them from each other', () => {
  const boxes = Array.from({ length: 300 }, (_, i) => box(-60 + (i % 20) * 6, 0, -60 + Math.floor(i / 20) * 6, -59 + (i % 20) * 6, 3, -59 + Math.floor(i / 20) * 6));
  const a = new World(boxes, 64, 64);
  const b = new World(boxes, 64, 64);
  for (let i = 0; i < 5; i++) {
    for (const w of [a, b]) assert.equal(w.raycast(-62, 1, -59.5, 1, 0, 0, 50).t, 2, 'the first wall is there for both');
  }
});

test('no hill crest is thin enough to see through', () => {
  for (const [id, seed] of [['openworld', 7], ['wildlands', 3]]) {
    const { map } = loadLevel(id, seed);
    const t = map.terrain;
    const rng = makeRng(3);
    let blocked = 0;
    for (let i = 0; i < 4000; i++) {
      const a = { x: rng.range(-25, 25), z: rng.range(-32, 32) };
      const turn = rng() * Math.PI * 2;
      const r = rng.range(5, 50);
      const b = { x: a.x + Math.cos(turn) * r, z: a.z + Math.sin(turn) * r };
      if (Math.abs(b.x) > map.halfW - 1 || Math.abs(b.z) > map.halfD - 1) continue;
      a.y = t.heightAt(a.x, a.z) + 1.62;
      b.y = t.heightAt(b.x, b.z) + 1.22;
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const d = [(b.x - a.x) / len, (b.y - a.y) / len, (b.z - a.z) / len];
      let first = null;
      for (let s = 0; s < len && first === null; s += 0.02) {
        if (a.y + d[1] * s < t.heightAt(a.x + d[0] * s, a.z + d[2] * s) - 0.001) first = s;
      }
      const hit = t.raycast(a.x, a.y, a.z, ...d, len);
      if (first === null) continue;
      blocked++;
      assert.ok(hit !== null && hit <= first + 0.001, `${id}: saw through the ground at ${first}, got ${hit}`);
      assert.ok(Math.abs(a.y + d[1] * hit - t.heightAt(a.x + d[0] * hit, a.z + d[2] * hit)) < 1e-4, 'stops on the surface');
    }
    assert.ok(blocked > 300, `only ${blocked} lines met the ground`);
  }
});

test('nothing on the open maps hangs in the air', () => {
  for (const make of [generateOpenWorld, generateWildlands]) {
    for (let seed = 1; seed <= 10; seed++) {
      const map = make(seed);
      const solid = map.boxes.filter((b) => !b.noStand);
      for (const b of solid) {
        let low = Infinity;
        for (let i = 0; i <= 8; i++) {
          for (let j = 0; j <= 8; j++) low = Math.min(low, map.terrain.heightAt(b.x0 + ((b.x1 - b.x0) * i) / 8, b.z0 + ((b.z1 - b.z0) * j) / 8));
        }
        if (b.y0 <= low + 0.02) continue;
        const held = solid.some((o) => o !== b && o.y0 < b.y0 - 0.02 && o.y1 > b.y0 - 0.02
          && o.x0 < b.x1 + 0.02 && o.x1 > b.x0 - 0.02 && o.z0 < b.z1 + 0.02 && o.z1 > b.z0 - 0.02);
        assert.ok(held, `${map.id}: ${b.mat} at ${b.x0.toFixed(1)},${b.z0.toFixed(1)} is ${(b.y0 - low).toFixed(2)} m up`);
      }
    }
  }
});

test('Open World houses stand on level ground, and can be entered and climbed', () => {
  for (const seed of [1, 2, 8, 11]) {
    const { world, nav } = loadLevel('openworld', seed);
    for (const [x, z, w, d] of both(HOUSES)) {
      const y = world.groundAt(x, z);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) assert.ok(Math.abs(world.groundAt(x + (sx * w) / 2, z + (sz * d) / 2) - y) < 0.02, `seed ${seed}: the house at ${x},${z} is on a slope`);
      const inside = (n) => Math.abs(n.x - x) < w / 2 - 0.3 && Math.abs(n.z - z) < d / 2 - 0.3;
      assert.ok(nav.nodes.some((n) => inside(n) && Math.abs(n.y - y) < 0.1), `seed ${seed}: no way into ${x},${z}`);
    }
    for (const [x, z, w, d] of both(TALL)) {
      const roof = world.groundAt(x, z) + 3.25;
      assert.ok(nav.nodes.some((n) => Math.abs(n.x - x) < w / 2 && Math.abs(n.z - z) < d / 2 && Math.abs(n.y - roof) < 0.1), `seed ${seed}: no way onto ${x},${z}`);
    }
  }
});

test('someone in a house shows only through its doors and windows', () => {
  const rng = makeRng(8);
  for (const seed of [1, 8]) {
    const { map, world } = loadLevel('openworld', seed);
    for (const [x, z, w, d] of both(HOUSES)) {
      const y = world.groundAt(x, z);
      const tall = TALL.some(([a, b]) => Math.abs(a) === Math.abs(x) && Math.abs(b) === Math.abs(z));
      const flip = HOUSES.some(([a, b]) => a === x && b === z) ? 1 : -1;
      for (let i = 0; i < 700; i++) {
        const turn = rng() * Math.PI * 2;
        const r = rng.range(8, 40);
        const eye = { x: x + Math.cos(turn) * r, z: z + Math.sin(turn) * r };
        if (Math.abs(eye.x) > map.halfW - 1 || Math.abs(eye.z) > map.halfD - 1) continue;
        eye.y = world.groundAt(eye.x, eye.z) + 1.62;
        const at = { x: x + rng.range(0.6 - w / 2, w / 2 - 0.6), y: y + (i % 2 ? 1.22 : 0.85), z: z + rng.range(0.6 - d / 2, d / 2 - 0.6) };
        if (!world.lineOfSight(eye, at)) continue;
        // Where the line comes in through the walls.
        const enter = (k, half) => Math.min((({ x, z })[k] - half - eye[k]) / (at[k] - eye[k]), (({ x, z })[k] + half - eye[k]) / (at[k] - eye[k]));
        const t = Math.max(0, enter('x', w / 2), enter('z', d / 2));
        const up = eye.y + (at.y - eye.y) * t - y;
        assert.ok(up > -0.001 && up < 2.5, `seed ${seed}: seen ${up.toFixed(2)} m up the wall of ${x},${z}`);
        const side = (eye.z + (at.z - eye.z) * t - z) * flip;
        if (tall) assert.ok(side < d / 2 - 0.001 || Math.abs(eye.x + (at.x - eye.x) * t - x) > w / 2 - 0.001, `seed ${seed}: seen past the stairs of ${x},${z}`);
      }
    }
  }
});

test('the walls of a room meet at the corners without overlapping', () => {
  const k = createMap({ halfW: 20, halfD: 20 });
  k.room(1, 2, 8, 6, 3, 'concrete', { north: [{ at: 4, width: 2 }] }, 0.35, 0, 0.3);
  const { boxes } = k.map;
  const world = new World(boxes, 20, 20);
  const area = boxes.filter((b) => b.y0 < 0).reduce((a, b) => a + (b.x1 - b.x0) * (b.z1 - b.z0), 0);
  // The whole ring, less the doorway.
  assert.ok(Math.abs(area - (8.35 * 6.35 - 7.65 * 5.65 - 2 * 0.35)) < 1e-9, String(area));
  for (const x of [-3.17, 5.17]) for (const z of [-1.17, 5.17]) assert.ok(world.overlaps(x - 0.001, 1, z - 0.001, x + 0.001, 1.1, z + 0.001), `open corner at ${x},${z}`);
  assert.ok(boxes.every((b) => b.y0 === -0.3 || b.y0 > 2), 'set into the ground');
  // The doorway is where it was asked for: four metres from the corner.
  assert.equal(world.lineOfSight({ x: 1, y: 1, z: -5 }, { x: 1, y: 1, z: 2 }), true);
  assert.equal(world.lineOfSight({ x: 2.2, y: 1, z: -5 }, { x: 2.2, y: 1, z: 2 }), false);
});

test('stairs whose edges fall exactly on the grid can still be climbed', () => {
  // Nodes sit at -9.65, -8.95, ...; each tread starts within a hair of one.
  for (const nudge of [-0.012, -0.0099, -1e-9, 0, 1e-9, 0.0099, 0.012]) {
    const k = createMap({ halfW: 10, halfD: 10 });
    for (let i = 0; i < 4; i++) k.box(-3.35 + nudge + 0.35 + i * 0.7, 0, 0, 0.7, 0.3 * (i + 1), 3);
    k.box(1.9, 0, 0, 5.2, 1.2, 3);
    const world = new World(k.map.boxes, 10, 10);
    const nav = new NavGrid(world);
    assert.ok(nav.nodes.some((n) => Math.abs(n.y - 1.2) < 0.01 && n.x > 1), `cut off at ${nudge}`);
  }
});

test('bots and their paths never pass through a wall', () => {
  for (const [mapId, mapSeed] of [['openworld', 21], ['random', 9], ['saltmarket', 1]]) {
    const m = new Match({ mapId, mapSeed, teamSize: 8, human: false, seed: 3, limit: 1e6, difficulty: 'elite' });
    const bare = new World(m.map.boxes, m.map.halfW, m.map.halfD);
    const through = (a, b, up) => {
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      return len > 1e-5 && !!bare.raycast(a.x, a.y + up, a.z, (b.x - a.x) / len, (b.y - a.y) / len, (b.z - a.z) / len, len)?.box;
    };
    const seen = new WeakSet();
    for (let i = 0; i < 25 * 60; i++) {
      const before = m.soldiers.map((s) => ({ ...s.pos }));
      m.step(1 / 60);
      for (const s of m.soldiers) {
        s.hp = 100;
        s.protect = 9;
        const a = before[s.id];
        assert.ok(!through(a, s.pos, 1), `${mapId}: soldier ${s.id} went through a wall at ${s.pos.x},${s.pos.z}`);
        const { path } = s.brain;
        if (!path || seen.has(path)) continue;
        seen.add(path);
        for (let k = 1; k < path.length; k++) {
          if (path[k].y > path[k - 1].y - 0.5) assert.ok(!through(path[k - 1], path[k], 1.2), `${mapId}: path through a wall at ${path[k].x},${path[k].z}`);
        }
      }
    }
  }
});

test('levelled ground stays level however high it stands', async () => {
  const { levelGround } = await import('../src/sim/terrain.js');
  const size = 81;
  const heights = new Float32Array(size * size);
  // A plateau eight metres up with a sheer drop all round it.
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) heights[z * size + x] = Math.hypot(x - 40, z - 40) < 14 ? 8 : 0;
  levelGround(heights, size, size, [[0, 0, 12]], 0.4);
  const t = new Terrain(40, 40, heights);
  for (let a = 0; a < 6.3; a += 0.3) assert.equal(t.heightAt(Math.cos(a) * 10.5, Math.sin(a) * 10.5), t.heightAt(0, 0));
  for (let z = 1; z < size; z++) for (let x = 1; x < size; x++) assert.ok(Math.abs(heights[z * size + x] - heights[z * size + x - 1]) < 0.401);
});

test('smoothing a path never divides by zero where one point sits above another', () => {
  const terrain = new Terrain(20, 20, new Float32Array(41 * 41));
  const nav = new NavGrid(new World([], 20, 20, terrain));
  const a = nav.nearest({ x: 0, y: 0, z: 0 });
  const above = { ...a, y: a.y + 3 };
  assert.equal(nav.straight(a, above), false);
  assert.equal(nav.straight(a, { ...a }), false);
});
