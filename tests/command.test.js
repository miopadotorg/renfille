import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { dist2D } from '../src/core/math.js';

const STEP = 1 / 60;
const make = (extra = {}) => new Match({ mapId: 'foundry', modeId: 'tdm', teamSize: 5, drop: true, seed: 7, limit: 9999, ...extra });
const run = (match, seconds) => {
  for (let i = 0; i < seconds / STEP; i++) match.step(STEP);
};
const land = (match) => {
  for (let i = 0; i < 40 / STEP && match.soldiers.some((s) => s.air); i++) match.step(STEP);
};
const side = (match, team) => match.soldiers.filter((s) => s.team === team);
const kill = (match, victim) => {
  victim.protect = 0;
  match.damage(victim, 999, match.soldiers.find((s) => s.team !== victim.team), { weapon: 'harrier' });
};
// How far from the commander's spot a follower may be given a place.
const reach = (match) => 2 + 2 * Math.sqrt(match.teamSize) + 6;

test('the player commands their side and a bot is picked to command the other', () => {
  const match = make();
  assert.equal(match.command.of(0), match.player);
  const foe = match.command.of(1);
  assert.ok(foe.isBot && foe.team === 1);
});

test("both squads come down round their commander, the player's where the player picked", () => {
  for (const teamSize of [3, 10]) {
    const match = make({ teamSize });
    const spot = match.pickLanding(-8, 6);
    for (const team of [0, 1]) {
      const at = team === 0 ? spot : match.command.of(1).air.to;
      for (const s of side(match, team)) {
        assert.ok(dist2D(s.air.to, at) <= reach(match), `${teamSize}v${teamSize}: ${s.name} heads ${dist2D(s.air.to, at).toFixed(1)} m off`);
      }
    }
  }
});

test('followers go where the player goes; a hold order or a dragged zone overrides that', () => {
  const match = make({ mapId: 'openworld' });
  match.pickLanding(0, 40);
  land(match);
  const me = match.player;
  const bot = side(match, 0)[1].brain;
  const node = match.nav.nearest({ x: 30, y: match.world.groundAt(30, -20), z: -20 }, 10);
  Object.assign(me.pos, { x: node.x, y: node.y, z: node.z });
  let goal = bot.pickGoal();
  assert.equal(goal.kind, 'follow');
  assert.ok(dist2D(goal, me.pos) <= reach(match));

  match.order = 'hold';
  match.holdPoint = { x: 5, y: 0, z: 5 };
  assert.equal(bot.pickGoal().kind, 'hold');

  assert.ok(match.territory.call(0, { x: me.pos.x, z: me.pos.z }, match.territory.home[1]));
  assert.equal(match.order, 'follow');
  assert.equal(bot.pickGoal().kind, 'battle');
});

test('a zone the player did not call does not draw their squad away', () => {
  const match = make();
  assert.ok(match.territory.call(1, match.territory.home[1], match.territory.home[0]));
  assert.equal(side(match, 0)[1].brain.pickGoal().kind, 'follow');
});

test('enemy followers stay with their commander', () => {
  const match = make({ teamSize: 5 });
  match.pickLanding(0, 0);
  run(match, 25);
  const leader = match.command.of(1);
  for (const s of side(match, 1)) {
    if (s === leader || !s.alive) continue;
    assert.equal(s.brain.pickGoal().kind, 'follow');
    assert.ok(dist2D(s.brain.pickGoal(), match.command.anchor(1)) <= reach(match));
  }
});

test('the enemy keeps its commander through a death, and its squad waits for them', () => {
  const match = make();
  land(match);
  const leader = match.command.of(1);
  const mate = side(match, 1).find((s) => s !== leader);
  kill(match, mate);
  run(match, 1);
  kill(match, leader);
  assert.equal(match.command.of(1), leader);
  // The follower's own wait is over first; it stays down until the commander is back.
  run(match, 3);
  assert.ok(!mate.alive && !leader.alive);
  run(match, 1.2);
  assert.ok(mate.alive && leader.alive);
  assert.ok(dist2D(mate.air.to, leader.air.to) <= reach(match));
});

test('in Last Squad another bot takes over from a fallen commander', () => {
  const match = make({ modeId: 'elim' });
  const first = match.command.of(1);
  land(match);
  kill(match, first);
  const next = match.command.of(1);
  assert.ok(next !== first && next.alive && next.team === 1);
  assert.ok(match.takeEvents().some((e) => e.type === 'commander' && e.soldier === next));
});

test('the player keeps command through a death, and the squad waits to drop with them', () => {
  const match = make();
  land(match);
  const me = match.player;
  const mate = side(match, 0)[1];
  kill(match, mate);
  kill(match, me);
  assert.equal(match.command.of(0), me);
  run(match, 6);
  assert.ok(!me.alive && !mate.alive);
  const spot = match.pickLanding(4, -4);
  run(match, 0.2);
  assert.ok(me.alive && mate.alive);
  assert.ok(dist2D(mate.air.to, spot) <= reach(match));
});

test('in Last Squad a bot leads once the player is out, until the next round', () => {
  const match = make({ modeId: 'elim' });
  land(match);
  const me = match.player;
  kill(match, me);
  assert.ok(match.command.of(0).isBot && match.command.of(0).alive);
  for (const s of side(match, 1)) kill(match, s);
  run(match, 6);
  assert.equal(match.mode.round, 2);
  assert.equal(match.command.of(0), me);
});
