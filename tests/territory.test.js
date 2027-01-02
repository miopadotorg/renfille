import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { MAP_LIST } from '../src/sim/maps/index.js';
import { ZONE_DIAMETER } from '../src/sim/territory.js';

const make = (opts = {}) => new Match({ mapId: 'foundry', modeId: 'tdm', human: true, teamSize: 3, seed: 4, mapSeed: 7, limit: 9999, ...opts });
const run = (m, seconds) => {
  for (let i = 0; i < seconds * 60 && !m.over; i++) m.step(1 / 60);
};
// Parks everyone out of the way so that a test can place soldiers by hand.
const clear = (m) => {
  for (const s of m.soldiers) s.alive = false;
};
const place = (m, i, x, z) => Object.assign(m.soldiers[i], { alive: true, pos: { x, y: 0, z } });

test('each side starts with half the field on every map', () => {
  for (const { id } of MAP_LIST) {
    const t = make({ mapId: id }).territory;
    assert.ok(Math.abs(t.share(0) - 0.5) < 0.02, `${id}: ${t.share(0)}`);
    for (const team of [0, 1]) assert.equal(t.owner[t.index(t.home[team].x, t.home[team].z)], team, id);
  }
});

test('a soldier claims a 5 m circle, and shared ground is contested', () => {
  assert.equal(ZONE_DIAMETER, 5);
  const m = make();
  const t = m.territory;
  const [x, z] = [t.home[1].x, t.home[1].z];
  clear(m);
  place(m, 0, x, z);
  t.claim();
  assert.equal(t.owner[t.index(x, z)], 0);
  assert.equal(t.owner[t.index(x + 1.8, z)], 0);
  assert.equal(t.owner[t.index(x + 4.5, z)], 1);
  place(m, 3, x + 2, z);
  t.claim();
  assert.equal(t.standing[t.index(x + 1, z)], 3);
});

test('a dragged zone must reach ground the team does not hold', () => {
  const t = make().territory;
  const [mine, theirs] = t.home;
  assert.equal(t.call(0, mine, { x: mine.x + 1, z: mine.z }), null);
  const zone = t.call(0, mine, theirs);
  assert.ok(zone);
  assert.ok(Math.hypot(zone.x0 - zone.x1, zone.z0 - zone.z1) <= t.radius * 3 + 1e-6, 'long drags are trimmed');
  const again = t.call(0, mine, theirs);
  assert.equal(t.battles.filter((b) => b.by === 0).length, 1, 'a second drag moves the zone');
  assert.notEqual(again.id, zone.id);
});

test('the side holding a battle zone takes all of it', () => {
  const m = make();
  const t = m.territory;
  const zone = t.call(0, t.home[0], { x: 0, z: -6 });
  clear(m);
  place(m, 0, zone.x1, zone.z1);
  for (let i = 0; i < 60 && t.battles.includes(zone); i++) t.fight(zone, 0.2);
  assert.ok(!t.battles.includes(zone));
  t.eachCell(zone, (i) => assert.equal(t.owner[i], 0));
  const end = m.events.find((e) => e.type === 'battleEnd');
  assert.equal(end.team, 0);
  assert.ok(t.share(0) > 0.5);
});

test('the enemy drags zones too, and both sides go to fight there', () => {
  const m = make({ teamSize: 10 });
  clear(m);
  place(m, 0, m.territory.home[0].x, m.territory.home[0].z);
  run(m, 0);
  m.territory.callWait[1] = 0;
  m.territory.command(0.2);
  const zone = m.territory.battles.find((b) => b.by === 1);
  assert.ok(zone, 'the enemy commander called one');
  assert.equal(m.territory.battles.filter((b) => b.by === 0).length, 0, 'the player calls their own');
  for (const bot of [m.bots.find((b) => b.soldier.team === 0), m.bots.find((b) => b.soldier.team === 1)]) {
    const goal = m.territory.goalFor(bot);
    assert.equal(goal.kind, 'battle');
    assert.ok(m.territory.inside({ ...zone, r: zone.r + 4 }, goal.x, goal.z));
  }
});

test('holding more ground scores points, fairly', () => {
  const m = make({ mapId: 'wildlands', modeId: 'dom', teamSize: 3, limit: 0 });
  const { mode, territory: t } = m;
  for (let i = 0; i < 60; i++) mode.scoreGround(10);
  assert.deepEqual(mode.score, [0, 0], 'nothing for the opening split');
  // Give team 0 six tenths of the field.
  for (let i = 0; t.share(0) < 0.6; i++) t.set(i, 0);
  for (let i = 0; i < 30; i++) mode.scoreGround(10);
  assert.ok(mode.score[0] >= 85 && mode.score[0] <= 100, String(mode.score[0]));
  assert.equal(mode.score[1], 0);
  assert.equal(mode.ground[0], mode.score[0]);
  assert.ok(m.events.some((e) => e.type === 'ground' && e.team === 0));
});

test('a round of Last Squad that times out goes to the side with more ground', () => {
  const m = make({ modeId: 'elim' });
  const { mode, territory: t } = m;
  for (let i = t.owner.length - 1; t.share(1) < 0.6; i--) t.set(i, 1);
  mode.overtime = true;
  mode.zones = [{ ...m.map.zones[0], owner: -1, cap: 0, capTeam: -1 }];
  mode.timeLeft = 0;
  mode.update(1 / 60);
  assert.deepEqual(mode.score, [0, 1]);
});

test("a person's squad is sent nowhere they did not say; a bot commander drags zones itself", () => {
  const m = make();
  const t = m.territory;
  t.command(120);
  assert.equal(t.battles.filter((b) => b.by === 0).length, 0);
  assert.equal(t.battles.filter((b) => b.by === 1).length, 1);
});

test('battle zones appear and are settled in a real match', () => {
  for (const [mapId, teamSize] of [['foundry', 3], ['openworld', 50]]) {
    const m = make({ mapId, teamSize, human: false });
    let called = 0;
    let ended = 0;
    for (let i = 0; i < 150 * 60; i++) {
      m.step(1 / 60);
      for (const e of m.takeEvents()) {
        if (e.type === 'battle') called++;
        if (e.type === 'battleEnd') ended++;
      }
    }
    assert.ok(called >= 2 && ended >= 1, `${mapId}: ${called} called, ${ended} ended`);
  }
});
