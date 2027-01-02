import test from 'node:test';
import assert from 'node:assert/strict';
import { startLevel, isSoftware, retune, MIN_SCALE } from '../src/client/quality.js';

test('Auto never starts on Ultra, and starts low without a graphics card', () => {
  assert.equal(startLevel('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'), 0);
  assert.equal(startLevel('ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11)'), 2);
  assert.equal(startLevel('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)'), 0);
  assert.equal(startLevel('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)'), 1);
  assert.ok(isSoftware('Microsoft Basic Render Driver') && !isSoftware('NVIDIA GeForce GTX 1650'));
  assert.equal(startLevel('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)'), 1);
  assert.equal(startLevel('Adreno (TM) 740'), 1);
  assert.equal(startLevel(''), 1);
});

test('slow frames shrink the picture, then drop a level', () => {
  const slow = retune(30, 1, { canDrop: true });
  assert.ok(slow.scale < 0.8 && !slow.drop);
  assert.ok(retune(30, 0.7, { canDrop: true }).drop);
  assert.deepEqual(retune(20, MIN_SCALE, { canDrop: false }), { scale: MIN_SCALE, drop: false });
  let scale = 1;
  for (let i = 0; i < 20; i++) scale = retune(20, scale).scale;
  assert.equal(scale, MIN_SCALE);
});

test('fast frames win the resolution back', () => {
  assert.ok(retune(60, 0.7).scale > 0.7);
  assert.deepEqual(retune(60, 1), { scale: 1, drop: false });
  assert.deepEqual(retune(53, 0.7), { scale: 0.7, drop: false });
});

test('a fixed resolution only ever drops the level', () => {
  assert.deepEqual(retune(30, 1, { dynamic: false, canDrop: true }), { scale: 1, drop: true });
  assert.deepEqual(retune(30, 1, { dynamic: false }), { scale: 1, drop: false });
});
