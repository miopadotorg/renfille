import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { Recorder, Replay } from '../src/client/replay.js';
import { Chatter } from '../src/client/chatter.js';

function record(seconds, seed = 4) {
  const match = new Match({ mapId: 'foundry', modeId: 'tdm', difficulty: 'elite', seed });
  const recorder = new Recorder();
  const events = [];
  for (let i = 0; i < seconds * 60 && !match.over; i++) {
    match.step(1 / 60);
    const batch = match.takeEvents();
    recorder.push(match, batch);
    events.push(...batch);
  }
  return { match, recorder, events };
}

test('recorder keeps a bounded window of history', () => {
  const { recorder } = record(20);
  assert.equal(recorder.frames.length, 480);
  recorder.clear();
  assert.equal(recorder.frames.length, 0);
});

test('replay plays a window through without touching the live match', () => {
  const { match, recorder } = record(20);
  const live = match.soldiers.map((s) => ({ ...s.pos }));
  const end = match.time;
  const replay = new Replay(recorder.range(end - 3, end), { soldiers: match.soldiers, killer: 3, speed: 0.5 });
  const expected = recorder.range(end - 3, end).flatMap((f) => f.shots).length;
  let shots = 0;
  let steps = 0;
  while (!replay.done && steps++ < 2000) {
    shots += replay.update(1 / 60).length;
    for (const g of replay.ghosts) {
      assert.ok(Number.isFinite(g.pos.x + g.pos.y + g.pos.z + g.yaw + g.pitch));
      assert.ok(g.weapon.def);
    }
  }
  // Half speed: three seconds of footage takes about six.
  assert.ok(steps > 330 && steps < 390, `steps ${steps}`);
  assert.ok(shots >= expected - 3);
  assert.deepEqual(match.soldiers.map((s) => ({ ...s.pos })), live);
});

test('squad radio only speaks for living teammates and does not spam', () => {
  const match = new Match({ mapId: 'saltmarket', modeId: 'tdm', difficulty: 'elite', seed: 9, human: true });
  const me = match.soldiers.find((s) => !s.bot);
  const chatter = new Chatter();
  const calls = [];
  for (let i = 0; i < 120 * 60 && !match.over; i++) {
    match.step(1 / 60);
    for (const e of match.takeEvents()) {
      const call = chatter.hear(e, match, me, me.yaw);
      if (call) calls.push({ ...call, t: match.time });
    }
  }
  assert.ok(calls.length > 3, `only ${calls.length} calls`);
  const allies = match.soldiers.filter((s) => s !== me && s.team === me.team).map((s) => s.name);
  for (const c of calls) assert.ok(allies.includes(c.name), c.name);
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].t - calls[i - 1].t >= 1.7);
});

test('the step that ends a match can still be replayed', () => {
  const match = new Match({ mapId: 'foundry', modeId: 'tdm', difficulty: 'elite', seed: 13, limit: 3 });
  const recorder = new Recorder();
  let kill = null;
  while (!match.over && match.time < 200) {
    match.step(1 / 60);
    const events = match.takeEvents();
    if (!match.over || events.some((e) => e.type === 'matchEnd')) recorder.push(match, events);
    kill = events.find((e) => e.type === 'kill') || kill;
  }
  assert.ok(match.over);
  const last = recorder.frames.at(-1);
  assert.equal(last.s[kill.victim.id].alive, false);
});
