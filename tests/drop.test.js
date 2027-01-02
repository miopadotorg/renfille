import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { PLAN_TIME, READY_TIME, WAIT_TIME, openSky } from '../src/sim/drop.js';
import { MAPS } from '../src/sim/maps/index.js';
import { dist2D } from '../src/core/math.js';

const STEP = 1 / 60;
const make = (extra = {}) => new Match({ mapId: 'foundry', modeId: 'tdm', teamSize: 5, drop: true, seed: 7, limit: 9999, ...extra });
const run = (match, seconds, cmd) => {
  for (let i = 0; i < seconds / STEP; i++) match.step(STEP, cmd);
};
const until = (match, seconds, done) => {
  for (let i = 0; i < seconds / STEP; i++) {
    if (done()) return true;
    match.step(STEP);
  }
  return done();
};

test('everyone starts in the plane and comes down on walkable, open ground', () => {
  for (const mapId of Object.keys(MAPS)) {
    const match = make({ mapId, human: false });
    assert.ok(match.soldiers.every((s) => s.air && s.pos.y > 30), mapId);
    const targets = match.soldiers.map((s) => s.air.to);
    const landed = new Set();
    assert.ok(until(match, 20, () => {
      for (const s of match.soldiers) {
        if (s.air || landed.has(s.id) || !s.alive) continue;
        landed.add(s.id);
        assert.ok(dist2D(s.pos, targets[s.id]) < 0.1, `${mapId}: came down off the mark`);
        assert.ok(openSky(match, s.pos), `${mapId}: came down under a roof`);
        assert.ok(!match.world.overlaps(s.pos.x - 0.2, s.pos.y + 0.1, s.pos.z - 0.2, s.pos.x + 0.2, s.pos.y + 1.5, s.pos.z + 0.2), `${mapId}: came down inside something`);
      }
      return landed.size === match.soldiers.length;
    }), `${mapId}: not everyone landed`);
    // Not all in one heap.
    assert.ok(new Set(targets.map((p) => `${Math.round(p.x / 3)},${Math.round(p.z / 3)}`)).size > 4, `${mapId}: one heap`);
  }
});

test('the player chooses where to land, and the plane leaves soon after', () => {
  const match = make();
  const me = match.player;
  assert.equal(match.freeze, PLAN_TIME);
  const spot = match.pickLanding(6, -4);
  assert.ok(spot);
  assert.ok(match.freeze <= READY_TIME);
  assert.ok(until(match, 12, () => !me.air));
  assert.ok(dist2D(me.pos, spot) < 0.1);
  assert.equal(match.pickLanding(0, 0), null, 'no choosing once on the ground');
});

test('those in the air cannot be hurt, capture nothing and hold no ground', () => {
  const match = make({ modeId: 'dom', human: false });
  run(match, 1.5);
  const s = match.soldiers.find((o) => o.air);
  match.damage(s, 500, match.soldiers.find((o) => o.team !== s.team), { weapon: 'harrier' });
  assert.equal(s.hp, 100);
  assert.ok(match.mode.zones.every((z) => z.cap === 0));
});

test('after a death the player is waited for, then sent down anyway', () => {
  const match = make();
  const me = match.player;
  match.pickLanding(0, 0);
  assert.ok(until(match, 12, () => !me.air));
  me.protect = 0;
  match.damage(me, 500, match.soldiers.find((o) => o.team === 1), { weapon: 'harrier' });
  assert.ok(!me.alive);
  run(match, 4);
  assert.ok(!me.alive, 'still waiting for a choice');
  const spot = match.pickLanding(-5, 8);
  assert.ok(spot);
  assert.ok(until(match, 1, () => me.alive));
  assert.ok(until(match, 12, () => !me.air));
  assert.ok(dist2D(me.pos, spot) < 0.1);

  me.protect = 0;
  match.damage(me, 500, match.soldiers.find((o) => o.team === 1), { weapon: 'harrier' });
  assert.ok(until(match, WAIT_TIME + 5, () => me.alive), 'sent down without a choice');
});

test('a dropped match is fought to a result in every mode', () => {
  for (const modeId of ['tdm', 'dom', 'hill', 'elim']) {
    const match = make({ modeId, human: false, difficulty: 'elite', limit: modeId === 'elim' ? 2 : 0 });
    run(match, 90);
    assert.ok(match.soldiers.reduce((a, s) => a + s.kills, 0) > 3, `${modeId}: nobody fought`);
  }
});
