import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { Planner, THREADS } from '../src/sim/planner.js';
import { serve } from '../src/sim/serve.js';

// Workers stood in for by plain queues, delivered when the test says so.
function fake(count = THREADS) {
  const mail = [];
  const ports = Array.from({ length: count }, () => {
    const port = { sent: [] };
    const handle = serve((msg) => mail.push(() => port.onmessage({ data: structuredClone(msg) })));
    port.postMessage = (msg) => {
      const copy = structuredClone(msg);
      port.sent.push(copy.type);
      mail.push(() => handle(copy));
    };
    return port;
  });
  const deliver = () => {
    while (mail.length) mail.shift()();
  };
  return { ports, deliver };
}

const opts = { mapId: 'openworld', modeId: 'tdm', teamSize: 30, human: false, seed: 5, mapSeed: 3, limit: 999 };

function play(match, seconds, after = () => {}) {
  const seen = { shot: 0, kill: 0 };
  for (let i = 0; i < seconds * 60; i++) {
    match.step(1 / 60);
    for (const e of match.takeEvents()) if (e.type in seen) seen[e.type]++;
    after();
  }
  return seen;
}

test('bots fight on with four threads answering for them', () => {
  const { ports, deliver } = fake();
  const planner = new Planner(ports);
  const match = new Match(opts);
  planner.use(match);
  deliver();
  assert.ok(match.senses === planner);
  const seen = play(match, 75, deliver);
  assert.ok(!planner.dead);
  assert.ok(seen.shot > 100, `only ${seen.shot} shots`);
  assert.ok(seen.kill > 5, `only ${seen.kill} kills`);
  for (const p of ports) assert.ok(p.sent.filter((t) => t === 'work').length > 100, 'a thread was left idle');
});

test('a match carries on alone when the threads stop answering', () => {
  const { ports, deliver } = fake();
  const planner = new Planner(ports);
  const match = new Match(opts);
  planner.use(match);
  deliver();
  play(match, 5);
  assert.ok(planner.dead);
  assert.ok(match.senses === null);
  assert.ok(match.bots.every((b) => !b.waiting));
  const seen = play(match, 70);
  assert.ok(seen.shot > 100, `only ${seen.shot} shots`);
});

test('a new match ignores answers meant for the last one', () => {
  const { ports, deliver } = fake();
  const planner = new Planner(ports);
  const first = new Match(opts);
  planner.use(first);
  deliver();
  play(first, 5, deliver);
  const second = new Match({ ...opts, mapId: 'foundry', teamSize: 3 });
  planner.use(second);
  deliver();
  assert.ok(first.senses === null);
  assert.ok(second.senses === planner);
  assert.ok(!planner.dead);
});
