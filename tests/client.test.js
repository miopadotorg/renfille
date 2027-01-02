import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { Recorder, Replay } from '../src/client/replay.js';
import { Chatter } from '../src/client/chatter.js';
import * as THREE from 'three';
import { tileMesh } from '../src/client/tiles.js';
import { mergeByMaterial } from '../src/client/merge.js';
import { mergedRocks } from '../src/client/landscape.js';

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

test('cutting a mesh into tiles keeps every triangle and bounds each tile', () => {
  const count = 4000;
  const pos = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    const [x, z] = [(i * 37) % 200 - 100, (i * 91) % 300 - 150];
    pos.set([x, i % 7, z, x + 1, i % 5, z, x, 0, z + 1], i * 9);
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const parts = tileMesh(new THREE.Mesh(geometry), 30, 6);
  assert.ok(parts.length > 40);
  const seen = new Set();
  for (const { geometry: g } of parts) {
    const index = g.index.array;
    for (let i = 0; i < index.length; i += 3) {
      assert.deepEqual([index[i + 1], index[i + 2]], [index[i] + 1, index[i] + 2], 'corners keep their order');
      seen.add(index[i]);
      const p = new THREE.Vector3().fromArray(pos, index[i] * 3);
      assert.ok(g.boundingBox.containsPoint(p) && g.boundingSphere.distanceToPoint(p) < 1e-3);
    }
  }
  assert.equal(seen.size, count);
});

test('merging parts puts each one where it stood', () => {
  const material = new THREE.MeshBasicMaterial();
  const node = new THREE.Group();
  const expected = new THREE.Box3();
  const place = (geometry, x, turn, stretch) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.x = x;
    m.rotation.set(turn, turn * 2, 0);
    m.scale.set(1, stretch, 1);
    node.add(m);
    m.updateMatrixWorld();
    expected.expandByObject(m, true);
  };
  place(new THREE.BoxGeometry(1, 2, 3), 4, 0.4, 2);
  place(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), -6, 1.1, 1);
  const other = node.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())).children[2];
  mergeByMaterial(node);
  assert.equal(node.children.length, 2);
  assert.equal(node.children[0], other);
  const { position, normal } = node.children[1].geometry.attributes;
  assert.equal(position.count, 72);
  const box = new THREE.Box3().setFromBufferAttribute(position);
  assert.ok(box.min.distanceTo(expected.min) < 1e-5 && box.max.distanceTo(expected.max) < 1e-5);
  // Every triangle still faces the way its normals say.
  for (let i = 0; i < position.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, i + k));
    const face = b.sub(a).cross(c.sub(a)).normalize();
    assert.ok(face.dot(new THREE.Vector3().fromBufferAttribute(normal, i)) > 0.999);
  }
});

test('boulders fill their boxes and face outwards', () => {
  const boxes = [{ x0: 2, x1: 5, y0: 0, y1: 2, z0: -3, z1: 0 }, { x0: -9, x1: -7, y0: 1, y1: 3, z0: 4, z1: 7 }];
  const { attributes: { position, normal }, index } = mergedRocks(boxes, 5, 9);
  const each = position.count / 2;
  assert.equal(each, 6 * 9 * 9 + 2, 'welded into one closed skin');
  assert.equal(index.count, 2 * 6 * 9 * 9 * 6);
  boxes.forEach((b, k) => {
    const centre = new THREE.Vector3((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
    const size = new THREE.Box3();
    for (let i = k * each; i < (k + 1) * each; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(position, i);
      size.expandByPoint(p);
      assert.ok(p.sub(centre).dot(new THREE.Vector3().fromBufferAttribute(normal, i)) > 0, 'inside out');
    }
    const s = size.getSize(new THREE.Vector3());
    assert.ok(s.x > (b.x1 - b.x0) * 0.8 && s.x < (b.x1 - b.x0) * 1.3);
  });
});
