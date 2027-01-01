import { generateMap } from '../src/sim/maps/generate.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { MAPS } from '../src/sim/maps/index.js';
import { generateWildlands } from '../src/sim/maps/wildlands.js';
import { MODES } from '../src/sim/modes.js';
import { emptyCmd } from '../src/sim/soldier.js';
import { PRIMARIES, ATTACHMENTS, PERKS, WEAPONS, fitWeapon, damageAt } from '../src/sim/weapons.js';
import { run } from '../tools/sim.mjs';

const DT = 1 / 60;
const advance = (match, seconds, cmd) => {
  for (let i = 0; i < seconds * 60 && !match.over; i++) match.step(DT, typeof cmd === 'function' ? cmd() : cmd);
};

// A human-controlled match with the bots frozen out of the way.
function sandbox(opts = {}) {
  const match = new Match({ mapId: 'foundry', modeId: 'tdm', seed: 3, ...opts });
  for (const bot of match.bots) bot.think = () => emptyCmd();
  advance(match, 3.2, emptyCmd());
  return match;
}

for (const mapId of Object.keys(MAPS)) {
  test(`${mapId}: every spawn, flag, hotzone and hotspot is reachable`, () => {
    const match = new Match({ mapId });
    const { map, nav } = match;
    assert.equal(map.spawns[0].length, map.spawns[1].length);
    assert.ok(map.zones.length === 3 && map.hills.length >= 3);
    const from = map.spawns[0][0];
    for (const p of [...map.spawns.flat(), ...map.zones, ...map.hotspots]) {
      const node = nav.nearest(p);
      assert.ok(Math.hypot(node.x - p.x, node.z - p.z) < 1 && Math.abs(node.y - p.y) < 0.5, `no footing at ${p.x},${p.y},${p.z}`);
      assert.ok(nav.findPath(from, p), `no path to ${p.x},${p.y},${p.z}`);
    }
    for (const h of map.hills) {
      const path = nav.findPath(from, h);
      const end = path.at(-1);
      assert.ok(Math.hypot(end.x - h.x, end.z - h.z) < h.r && Math.abs(end.y - h.y) < 0.5, `hotzone ${h.x},${h.z}`);
    }
  });

  for (const mode of MODES) {
    test(`${mapId} / ${mode.id}: bots finish a match without leaving the map`, () => {
      const r = run(mapId, mode.id, 'regular', 41);
      assert.ok(r.over, 'match did not finish');
      assert.ok(r.kills > 8, `only ${r.kills} kills`);
      assert.ok(r.stuck <= 1, `${r.stuck} stuck bots`);
      assert.ok(Math.max(...r.score) > 0);
      assert.ok(Math.min(...r.travelled) > 20, 'a bot barely moved');
    });
  }
}

test('same seed gives the same match', () => {
  const a = run('foundry', 'tdm', 'elite', 7, 60);
  const b = run('foundry', 'tdm', 'elite', 7, 60);
  assert.deepEqual([a.score, a.kills, a.shots], [b.score, b.kills, b.shots]);
});

test('harder bots beat easier bots', () => {
  let strong = 0;
  let weak = 0;
  for (const seed of [1, 2, 3, 4]) {
    const r = run('foundry', 'tdm', 'rookie', seed, 900, { allyDifficulty: 'elite' });
    strong += r.score[0];
    weak += r.score[1];
  }
  assert.ok(strong > weak * 1.6, `elite ${strong} vs rookie ${weak}`);
});

test('walking, jumping and wall collision', () => {
  const match = sandbox();
  const me = match.player;
  const start = { ...me.pos };
  advance(match, 1, { ...emptyCmd(), mz: 1, yaw: Math.PI });
  assert.ok(me.pos.z > start.z + 1.5, 'moved towards the back wall');
  advance(match, 4, { ...emptyCmd(), mz: 1, yaw: Math.PI, sprint: true });
  assert.ok(me.pos.z <= match.map.halfD - 0.34, 'stopped by the wall');
  advance(match, 0.15, { ...emptyCmd(), jump: true });
  assert.ok(me.pos.y > 0.3, 'jumped');
  advance(match, 1.5, emptyCmd());
  assert.ok(me.pos.y < 0.01, 'landed');
});

test('stairs lead up onto the furnace deck', () => {
  const match = sandbox();
  const me = match.player;
  me.pos = { x: 8, y: 0, z: 0 };
  advance(match, 1, { ...emptyCmd(), mz: 1, yaw: Math.PI / 2 });
  assert.ok(Math.abs(me.pos.y - 1.5) < 0.05, `height ${me.pos.y}`);
});

test('firing uses ammo and reloading restores it', () => {
  const match = sandbox();
  const me = match.player;
  advance(match, 0.5, { ...emptyCmd(), fire: true });
  const used = me.weapon.def.mag - me.weapon.mag;
  assert.ok(used >= 4 && used <= 8, `${used} rounds in half a second`);
  advance(match, 0.1, { ...emptyCmd(), reload: true });
  assert.ok(me.reloading > 0);
  advance(match, 3, emptyCmd());
  assert.equal(me.weapon.mag, me.weapon.def.mag);
  assert.equal(me.weapon.reserve, me.weapon.def.reserve - used);
});

test('semi-automatic weapons fire once per click', () => {
  const match = sandbox({ loadout: { primary: 'kite', tactical: 'flash' } });
  advance(match, 1, { ...emptyCmd(), fire: true });
  assert.equal(match.player.weapon.mag, WEAPONS.kite.mag - 1);
});

test('damage: headshots hit harder, friendly fire is off, armour soaks', () => {
  const match = sandbox();
  const me = match.player;
  const enemy = match.soldiers[3];
  const ally = match.soldiers[1];
  me.pos = { x: -8, y: 0, z: 18 };
  enemy.pos = { x: -8, y: 0, z: 12 };
  ally.pos = { x: 20, y: 0, z: 20 };
  const aimAt = (height) => ({ ...emptyCmd(), ads: true, pitch: Math.atan2(height - 1.62, 6) });
  const shootOnce = (height) => {
    enemy.hp = 100;
    enemy.protect = 0;
    advance(match, 0.5, aimAt(height));
    me.punchPitch = me.punchYaw = 0;
    advance(match, DT, { ...aimAt(height), fire: true });
    return 100 - enemy.hp;
  };
  const body = shootOnce(1.15);
  const head = shootOnce(1.66);
  assert.ok(body > 25 && head > body * 1.3, `body ${body} head ${head}`);

  enemy.armor = 100;
  assert.ok(shootOnce(1.15) < body * 0.5);

  ally.pos = { x: -8, y: 0, z: 15 };
  enemy.pos = { x: 20, y: 0, z: -20 };
  advance(match, 0.6, { ...aimAt(1.15), fire: true });
  assert.equal(ally.hp, 100);
});

test('a frag grenade hurts enemies in range and not teammates', () => {
  const match = sandbox();
  const [me, ally] = match.soldiers;
  const enemy = match.soldiers[3];
  me.pos = { x: -8, y: 0, z: 26 };
  ally.pos = { x: -8, y: 0, z: 15 };
  enemy.pos = { x: -9, y: 0, z: 15 };
  enemy.protect = ally.protect = 0;
  match.explode({ x: -8.5, y: 0.2, z: 15 }, me, 6.5, 140, 'frag');
  assert.ok(enemy.hp < 30);
  assert.equal(ally.hp, 100);
});

test('dying respawns in team deathmatch and not in Last Squad', () => {
  for (const [modeId, back] of [['tdm', true], ['elim', false]]) {
    const match = sandbox({ modeId });
    const me = match.player;
    me.protect = 0;
    match.damage(me, 500, match.soldiers[3], { weapon: 'harrier' });
    assert.equal(me.alive, false);
    assert.equal(match.soldiers[3].kills, 1);
    advance(match, 4.5, emptyCmd());
    assert.equal(me.alive, back, modeId);
  }
});

test('a lone soldier captures a domination flag and scores from it', () => {
  const match = sandbox({ modeId: 'dom' });
  const me = match.player;
  const flag = match.mode.zones[0];
  me.pos = { x: flag.x, y: flag.y, z: flag.z };
  advance(match, 8, emptyCmd());
  assert.equal(flag.owner, 0);
  advance(match, 3.1, emptyCmd());
  assert.ok(match.mode.score[0] >= 2);
});

test('kill streaks unlock rewards that can be used', () => {
  const match = sandbox();
  const me = match.player;
  const kill = (id) => {
    const e = match.soldiers[id];
    e.protect = 0;
    e.alive = true;
    e.hp = 100;
    match.damage(e, 500, me, { weapon: 'harrier' });
  };
  [3, 4, 5].forEach(kill);
  assert.ok(me.rewards.has('recon'));
  assert.ok(match.useStreak(me, 'recon'));
  assert.ok(match.recon[0] > 0);
  assert.equal(match.useStreak(me, 'recon'), false);
});

test('dropped weapons can be picked up', () => {
  const match = sandbox();
  const me = match.player;
  const enemy = match.soldiers[3];
  enemy.weapons[0] = { def: fitWeapon('longbow'), mag: 3, reserve: 10 };
  enemy.protect = 0;
  match.damage(enemy, 500, match.soldiers[1], { weapon: 'harrier' });
  me.pos = { ...enemy.pos };
  advance(match, DT * 2, { ...emptyCmd(), use: true });
  assert.equal(me.weapon.def.id, 'longbow');
  assert.equal(me.weapon.mag, 3);
  assert.equal(match.drops.at(-1).weapon, 'harrier');
});

test('attachments and perks change weapon stats without breaking them', () => {
  for (const id of PRIMARIES) {
    for (const [slot, group] of Object.entries(ATTACHMENTS)) {
      for (const pick of Object.keys(group.options)) {
        const def = fitWeapon(id, { [slot]: pick }, 'quickhands');
        assert.ok(def.mag >= 1 && Number.isInteger(def.mag));
        assert.ok(def.reload < WEAPONS[id].reload);
        assert.ok(damageAt(def, 0) >= damageAt(def, 100));
      }
    }
  }
  assert.ok(fitWeapon('harrier', { mag: 'extended' }).mag === 45);
  assert.ok(fitWeapon('longbow', { optic: 'x4' }).sight === 'scope');
  assert.equal(Object.keys(PERKS).length, 6);
});

test('generated arenas are playable, mirrored and repeatable', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const map = generateMap(seed);
    assert.equal(map.attempts, 1, `seed ${seed} needed a reroll`);
    assert.equal(map.zones.length, 3);
    assert.equal(map.hills.length, 5);
    assert.ok(map.hotspots.length >= 24, `seed ${seed} has few hotspots`);
    assert.equal(map.spawns[0].length, map.spawns[1].length);
    // Every box has a twin on the other side of the centre.
    const key = (b, s) => [b.x0 * s, b.x1 * s, b.z0 * s, b.z1 * s].sort((a, c) => a - c).map((v) => v.toFixed(2)).join() + b.y1.toFixed(2);
    const all = new Set(map.boxes.map((b) => key(b, 1)));
    for (const b of map.boxes) assert.ok(all.has(key(b, -1)), `seed ${seed}: unmatched box`);
  }
  assert.deepEqual(generateMap(7).boxes, generateMap(7).boxes);
  assert.notDeepEqual(generateMap(7).boxes, generateMap(8).boxes);
  assert.equal(generateMap(3, 'night').themeId, 'night');
});

test('bots play generated arenas to a finish', () => {
  for (const [seed, mode] of [[2, 'tdm'], [9, 'dom'], [21, 'hill'], [33, 'elim']]) {
    const r = run('random', mode, 'regular', seed, 900, { mapSeed: seed });
    assert.ok(r.over, `${mode} on seed ${seed} did not finish`);
    assert.ok(r.kills > 5);
    assert.ok(r.stuck < 4);
  }
});

test('standing on a box under a low roof ducks instead of trapping you', () => {
  const match = new Match({ mapId: 'whiteout', modeId: 'tdm', human: true, seed: 1, limit: 99 });
  const me = match.player;
  for (const s of match.soldiers) if (s !== me) s.alive = false;
  match.freeze = 0;
  me.pos = { x: 12.73, y: 0.901, z: -8.9 };
  for (let i = 0; i < 90; i++) match.step(1 / 60, { ...emptyCmd(), mz: 1, yaw: Math.PI / 2 });
  assert.ok(Math.abs(me.pos.x - 12.73) > 0.5, `still pinned at ${me.pos.x}`);
});

test('wildlands terrain is mirrored, walkable and repeatable', () => {
  for (const biome of ['dunes', 'tundra', 'moor']) {
    for (let seed = 1; seed <= 6; seed++) {
      const map = generateWildlands(seed, biome);
      const t = map.terrain;
      assert.ok(t.max > 2, `${biome} ${seed} is flat`);
      for (let x = -map.halfW; x < map.halfW; x += 3.3) {
        for (let z = -map.halfD; z < map.halfD; z += 2.7) {
          assert.ok(Math.abs(t.heightAt(x, z) - t.heightAt(-x, -z)) < 1e-4, `${biome} ${seed} not mirrored`);
          // No slope too steep to walk.
          assert.ok(t.normalAt(x, z).y > 0.82, `${biome} ${seed} has a cliff at ${x},${z}`);
        }
      }
    }
  }
  assert.deepEqual(generateWildlands(4).boxes, generateWildlands(4).boxes);
});

test('bullets and soldiers respect the ground', () => {
  const match = new Match({ mapId: 'wildlands', mapSeed: 3, modeId: 'tdm', human: true, seed: 1, limit: 99 });
  const world = match.world;
  const down = world.raycast(5, 20, 5, 0, -1, 0, 40);
  assert.ok(Math.abs(20 - down.t - world.groundAt(5, 5)) < 0.01);
  const me = match.player;
  for (const s of match.soldiers) if (s !== me) s.alive = false;
  match.freeze = 0;
  // Walk across the hills: feet never sink into the ground or hang in the air.
  for (const yaw of [0, 1.3, 2.9, 4.4]) {
    for (let i = 0; i < 400; i++) {
      match.step(1 / 60, { ...emptyCmd(), mz: 1, yaw });
      const ground = world.groundAt(me.pos.x, me.pos.z);
      assert.ok(me.pos.y >= ground - 0.01, `sank to ${me.pos.y} under ${ground}`);
      if (me.onGround) assert.ok(me.pos.y - world.supportHeight(me.pos.x, me.pos.z, me.pos.y + 0.1, 0.4) < 0.1, 'floating');
    }
  }
});

test('bots fight across the wildlands', () => {
  for (const [seed, mode] of [[1, 'tdm'], [2, 'dom'], [3, 'hill'], [4, 'elim']]) {
    const r = run('wildlands', mode, 'regular', seed, 900, { mapSeed: seed });
    assert.ok(r.over, `${mode} on seed ${seed} did not finish`);
    assert.ok(r.kills > 5);
    assert.ok(r.stuck < 4, `${r.stuck} bots stuck`);
  }
});
