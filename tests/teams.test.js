import test from 'node:test';
import assert from 'node:assert/strict';
import { Match, MAX_TEAM, loadLevel } from '../src/sim/match.js';
import { MAP_LIST } from '../src/sim/maps/index.js';
import { MODES } from '../src/sim/modes.js';

const run = (match, seconds) => {
  for (let i = 0; i < seconds * 60 && !match.over; i++) {
    match.step(1 / 60);
    match.takeEvents();
  }
};

test('every map has room for ten a side', () => {
  for (const { id } of MAP_LIST) {
    for (const seed of [1, 7, 999]) {
      const { map, world, nav } = loadLevel(id, seed);
      for (const list of map.spawns) {
        assert.ok(list.length >= MAX_TEAM, `${id} ${seed}: ${list.length} spawns`);
        for (const [i, p] of list.slice(0, MAX_TEAM).entries()) {
          assert.ok(nav.findPath(p, map.zones[1]), `${id} ${seed}: spawn ${i} is cut off`);
          assert.ok(!world.overlaps(p.x - 0.3, p.y + 0.5, p.z - 0.3, p.x + 0.3, p.y + 1.7, p.z + 0.3), `${id} ${seed}: spawn ${i} is inside something`);
          for (const q of list.slice(0, i)) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) >= 1.2, `${id} ${seed}: spawns overlap`);
        }
      }
    }
  }
});

test('team size can be fixed or random', () => {
  for (const n of [1, 2, 10]) {
    const match = new Match({ teamSize: n, human: false });
    assert.equal(match.soldiers.filter((s) => s.team === 0).length, n);
    assert.equal(match.soldiers.filter((s) => s.team === 1).length, n);
    assert.equal(new Set(match.soldiers.map((s) => s.name)).size, n * 2);
  }
  assert.equal(new Match({ teamSize: '4' }).soldiers.length, 8);
  const sizes = new Set();
  for (let seed = 1; seed <= 200; seed++) sizes.add(new Match({ teamSize: 'random', seed }).teamSize);
  assert.deepEqual([...sizes].sort((a, b) => a - b), Array.from({ length: MAX_TEAM }, (_, i) => i + 1));
});

test('the deathmatch target grows with the teams', () => {
  const limit = (n) => new Match({ teamSize: n }).mode.limit;
  assert.equal(limit(1), 15);
  assert.equal(limit(3), 40);
  assert.equal(limit(10), 135);
});

test('every mode plays at one a side and at ten a side', () => {
  for (const { id } of MODES) {
    for (const teamSize of [1, 10]) {
      const match = new Match({ modeId: id, teamSize, human: false, seed: 4 });
      run(match, 90);
      const kills = match.soldiers.reduce((a, s) => a + s.kills, 0);
      assert.ok(kills > 0, `${id} ${teamSize}: nobody fought`);
    }
  }
});
