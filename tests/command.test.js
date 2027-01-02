import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { dist2D } from '../src/core/math.js';

const STEP = 1 / 60;
const make = (extra = {}) => new Match({ mapId: 'foundry', modeId: 'tdm', teamSize: 10, drop: true, seed: 7, limit: 9999, ...extra });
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
const reach = (match) => 2 + 2 * Math.sqrt(match.teamSize / 3) + 6;
const soldiersOf = (match, leader) => match.command.squad(leader.team, leader.squad).filter((s) => s !== leader);

test('each side has three commanders, the player one of them, and everyone else is in a squad', () => {
  for (const teamSize of [3, 7, 10, 125]) {
    const match = make({ teamSize, mapId: teamSize > 10 ? 'openworld' : 'foundry' });
    for (const team of [0, 1]) {
      const leaders = match.command.leaders(team);
      assert.equal(leaders.length, 3);
      assert.equal(new Set(leaders).size, 3);
      const sizes = leaders.map((c) => match.command.squad(team, c.squad).length);
      assert.equal(sizes[0] + sizes[1] + sizes[2], teamSize);
      assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `uneven squads ${sizes}`);
    }
    assert.equal(match.command.leaders(0)[0], match.player);
    assert.ok(match.command.leaders(0).slice(1).concat(match.command.leaders(1)).every((c) => c.isBot));
  }
});

test('a side smaller than three has a commander for each soldier', () => {
  for (const teamSize of [1, 2]) {
    const match = make({ teamSize });
    assert.equal(match.command.leaders(0).length, teamSize);
    assert.ok(match.soldiers.every((s) => match.command.leads(s)));
  }
});

test("every squad comes down round its commander, the player's where the player picked", () => {
  for (const teamSize of [6, 10]) {
    const match = make({ teamSize });
    const spot = match.pickLanding(-8, 6);
    for (const team of [0, 1]) {
      for (const c of match.command.leaders(team)) {
        const at = c === match.player ? spot : c.air.to;
        for (const s of soldiersOf(match, c)) {
          assert.ok(dist2D(s.air.to, at) <= reach(match), `${teamSize}v${teamSize}: ${s.name} heads ${dist2D(s.air.to, at).toFixed(1)} m from ${c.name}`);
        }
      }
    }
  }
});

test('the squads of a side land apart from each other', () => {
  const match = make({ mapId: 'openworld', teamSize: 30, human: false });
  for (const team of [0, 1]) {
    const [a, b, c] = match.command.leaders(team).map((s) => s.air.to);
    for (const [p, q] of [[a, b], [a, c], [b, c]]) assert.ok(dist2D(p, q) > 5, `squads ${dist2D(p, q).toFixed(1)} m apart`);
  }
});

test("only the player's squad goes where the player does; a hold order or a dragged zone overrides that", () => {
  const match = make({ mapId: 'openworld' });
  match.pickLanding(0, 40);
  land(match);
  const me = match.player;
  const [mine] = soldiersOf(match, me);
  const ally = match.command.leaders(0)[1];
  const [theirs] = soldiersOf(match, ally);
  const node = match.nav.nearest({ x: 30, y: match.world.groundAt(30, -20), z: -20 }, 10);
  Object.assign(me.pos, { x: node.x, y: node.y, z: node.z });
  let goal = mine.brain.pickGoal();
  assert.equal(goal.kind, 'follow');
  assert.ok(dist2D(goal, me.pos) <= reach(match));
  goal = theirs.brain.pickGoal();
  assert.equal(goal.kind, 'follow');
  assert.ok(dist2D(goal, ally.pos) <= reach(match));
  assert.notEqual(ally.brain.pickGoal().kind, 'follow');

  match.order = 'hold';
  match.holdPoint = { x: node.x, y: node.y, z: node.z };
  assert.equal(mine.brain.pickGoal().kind, 'hold');
  assert.equal(theirs.brain.pickGoal().kind, 'follow');

  assert.ok(match.territory.call(0, { x: me.pos.x, z: me.pos.z }, match.territory.home[1]));
  assert.equal(match.order, 'follow');
  assert.equal(mine.brain.pickGoal().kind, 'battle');
  assert.equal(ally.brain.pickGoal().kind, 'battle');
});

test('a zone the player did not call does not draw their squad away', () => {
  const match = make();
  assert.ok(match.territory.call(1, match.territory.home[1], match.territory.home[0]));
  assert.equal(soldiersOf(match, match.player)[0].brain.pickGoal().kind, 'follow');
});

test('enemy soldiers stay with their own commander', () => {
  const match = make();
  match.pickLanding(0, 0);
  run(match, 25);
  for (const c of match.command.leaders(1)) {
    for (const s of soldiersOf(match, c)) {
      if (!s.alive) continue;
      assert.equal(s.brain.pickGoal().kind, 'follow');
      assert.ok(dist2D(s.brain.pickGoal(), match.command.anchor(s)) <= reach(match));
    }
  }
});

test('a bot commander keeps command through a death, and only their squad waits for them', () => {
  const match = make();
  land(match);
  const [first, second] = match.command.leaders(1);
  const mate = soldiersOf(match, first)[0];
  const other = soldiersOf(match, second)[0];
  kill(match, mate);
  kill(match, other);
  run(match, 1);
  kill(match, first);
  assert.equal(match.command.of(mate), first);
  // The soldier's own wait is over first; they stay down until the commander is back.
  run(match, 3);
  assert.ok(!mate.alive && !first.alive);
  assert.ok(other.alive, 'another squad was held back too');
  run(match, 1.2);
  assert.ok(mate.alive && first.alive);
  assert.ok(dist2D(mate.air.to, first.air.to) <= reach(match));
});

test('in Last Squad one of the squad takes over from a fallen commander', () => {
  const match = make({ modeId: 'elim' });
  const first = match.command.leaders(1)[2];
  land(match);
  kill(match, first);
  const next = match.command.leaders(1)[2];
  assert.ok(next !== first && next.alive && next.squad === first.squad && next.team === 1);
  assert.ok(match.takeEvents().some((e) => e.type === 'commander' && e.soldier === next));
});

test('the player keeps command through a death, and their squad waits to drop with them', () => {
  const match = make();
  land(match);
  const me = match.player;
  const mate = soldiersOf(match, me)[0];
  kill(match, mate);
  kill(match, me);
  assert.equal(match.command.of(mate), me);
  run(match, 6);
  assert.ok(!me.alive && !mate.alive);
  const spot = match.pickLanding(4, -4);
  run(match, 0.2);
  assert.ok(me.alive && mate.alive);
  assert.ok(dist2D(mate.air.to, spot) <= reach(match));
});

test('in Last Squad a bot leads the squad once the player is out, until the next round', () => {
  const match = make({ modeId: 'elim' });
  land(match);
  const me = match.player;
  kill(match, me);
  const stand = match.command.of(me);
  assert.ok(stand.isBot && stand.alive && stand.squad === me.squad);
  for (const s of match.soldiers) if (s.team === 1) kill(match, s);
  run(match, 6);
  assert.equal(match.mode.round, 2);
  assert.equal(match.command.of(me), me);
});
