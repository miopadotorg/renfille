import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { World } from '../src/sim/world.js';
import { SKILLS } from '../src/sim/bot.js';
import { createMap } from '../src/sim/mapkit.js';

const LEVELS = ['rookie', 'regular', 'elite', 'nightmare'];
const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];

// A bot at the origin looking down -Z and the player standing at (x, -away).
// Returns the median seconds until it has noticed them and until it fires.
function timing(level, { away = 20, x = 0, build, crouch = false, speed = 0, before } = {}) {
  const noticed = [];
  const fired = [];
  for (let seed = 1; seed <= 11; seed++) {
    const m = new Match({ mapId: 'foundry', teamSize: 1, human: true, seed, difficulty: level, limit: 9999 });
    const k = createMap({ halfW: 60, halfD: 60 });
    build?.(k);
    m.world = new World(k.map.boxes, 60, 60);
    m.time = 10;
    const me = m.player;
    const bot = m.bots[0];
    const s = bot.soldier;
    Object.assign(bot, { travel() {}, findCover: () => null, moveTo: () => 0, yaw: 0 });
    bot.memory.clear();
    me.height = crouch ? 1.25 : 1.8;
    me.vel = { x: speed, y: 0, z: 0 };
    let saw = null;
    let shot = null;
    for (let i = 1; i < 60 * 12 && shot === null; i++) {
      m.time += 1 / 60;
      me.pos = { x, y: 0, z: -away };
      s.pos = { x: 0, y: 0, z: 0 };
      before?.(bot, me, i);
      const cmd = bot.think(1 / 60);
      Object.assign(s, { yaw: cmd.yaw, pitch: cmd.pitch, adsT: cmd.ads ? 1 : 0, prev: { ...cmd } });
      if (saw === null && bot.memory.get(me.id)?.visible) saw = i / 60;
      if (cmd.fire) shot = i / 60;
    }
    noticed.push(saw ?? 99);
    fired.push(shot ?? 99);
  }
  return { noticed: middle(noticed), fired: middle(fired) };
}

// A wall a metre in front of the player with one opening.
const opening = (width, sill, top, z = -19) => (k) => k.wall(-8, z, 8, z, 3, 'concrete', [{ at: 8, width, sill, top }]);

test('nobody reacts in superhuman time, and each level is quicker than the last', () => {
  let last = { noticed: Infinity, fired: Infinity };
  for (const level of LEVELS) {
    const t = timing(level);
    assert.ok(t.noticed < last.noticed && t.fired < last.fired, `${level} is no quicker than the level below`);
    assert.ok(t.noticed >= 0.28, `${level} notices in ${t.noticed} s`);
    assert.ok(t.fired >= 0.4 && t.fired - t.noticed >= 0.1, `${level} fires after ${t.fired} s`);
    assert.ok(t.fired < 2.2, `${level} takes ${t.fired} s`);
    last = t;
  }
});

test('a sliver in a window or a crack is much harder to notice than someone in the open', () => {
  for (const level of LEVELS) {
    const open = timing(level).noticed;
    for (const [name, build] of [
      ['window', opening(1.4, 1.05, 2.1)],
      ['crack', opening(0.2, 0, 2.9)],
      ['head over a wall', (k) => k.box(0, 0, -19.3, 4, 1.4, 0.4)],
    ]) {
      const t = timing(level, { build }).noticed;
      assert.ok(t > open * 2.2 && t < 99, `${level}, ${name}: ${t} s against ${open} s in the open`);
    }
  }
});

test('distance, the corner of the eye, crouching and standing still all buy time', () => {
  const t = (opts) => timing('regular', opts).noticed;
  const plain = t();
  assert.ok(t({ away: 8 }) < plain);
  assert.ok(t({ away: 42 }) > plain * 1.4);
  assert.ok(t({ away: 15, x: 13 }) > plain * 1.4, 'off to one side');
  assert.ok(t({ crouch: true }) > plain * 1.15);
  assert.ok(t({ speed: 4.5 }) < plain * 0.85, 'running draws the eye');
});

test('a shot or a warning brings notice sooner, but not at once', () => {
  const plain = timing('elite').noticed;
  const loud = timing('elite', { before: (bot, me) => (me.lastShot = bot.match.time) }).noticed;
  const told = timing('elite', { before: (bot, me, i) => i === 1 && bot.suppress(me) }).noticed;
  assert.ok(loud < plain && told < plain);
  assert.ok(loud > 0.12 && told > 0.12, `${loud}, ${told}`);
});

test('walls still hide people completely, however loud they are', () => {
  const t = timing('nightmare', { build: (k) => k.wall(-8, -19, 8, -19, 3, 'concrete'), before: (bot, me) => bot.suppress(me) });
  assert.equal(t.noticed, 99);
  assert.equal(t.fired, 99);
});

test('a bot stays with its target for a moment when another turns up', () => {
  const m = new Match({ mapId: 'foundry', teamSize: 2, human: true, seed: 2, difficulty: 'regular', limit: 9999 });
  const bot = m.bots.find((b) => b.soldier.team === 1);
  const [far, near] = m.soldiers.filter((s) => s.team === 0).map((s) => bot.mem(s));
  for (const mem of [far, near]) mem.visible = true;
  far.enemy.pos = { ...bot.soldier.pos, x: bot.soldier.pos.x + 15 };
  near.visible = false;
  bot.target = bot.chooseTarget(1);
  // Compared as true or false: a failed look at whole soldiers prints the match.
  assert.ok(bot.target === far);
  near.visible = true;
  near.enemy.pos = { ...bot.soldier.pos, x: bot.soldier.pos.x + 3 };
  assert.ok(bot.chooseTarget(1 / 60) === far, 'not in the very next tick');
  assert.ok(bot.chooseTarget(SKILLS.regular.decide * 1.4) === near, 'but soon');
});
