// Articulated soldier models with procedural animation.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildGun } from './guns.js';
import { shade } from './lite.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeByMaterial } from './merge.js';
import { fabricNormal, wearMap } from './textures.js';
import { damp, clamp, lerp, wrapAngle, makeRng } from '../core/math.js';

export const TEAM_COLORS = ['#39c6ff', '#ff5a36'];
const UNIFORM = [
  { cloth: '#46597a', vest: '#222f43', skin: '#c89070', gear: '#31445c', strap: '#1b2432', head: 'helmet' },
  { cloth: '#8a7050', vest: '#3f3124', skin: '#a96f4d', gear: '#6a5236', strap: '#2a2018', head: 'scarf' },
];
const BOOT = '#2a2724';

// Woven mottling shared by every uniform.
let weave = null;
function weaveTexture() {
  if (weave) return weave;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#d8d8d8';
  g.fillRect(0, 0, 64, 64);
  const rng = makeRng(31);
  for (let i = 0; i < 420; i++) {
    const v = Math.round(rng.range(150, 255));
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.globalAlpha = 0.5;
    g.fillRect(rng() * 64, rng() * 64, rng.range(1, 7), rng.range(1, 5));
  }
  weave = new THREE.CanvasTexture(c);
  weave.colorSpace = THREE.SRGBColorSpace;
  return weave;
}

const geoCache = new Map();
const cached = (key, make) => {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
};
// Three levels of detail: 0 close up, 1 mid range (and the best that phones and
// the lower settings use), 2 far off. Fewer sides, then fewer small parts.
const SMALLEST = [0, 0.034, 0.065];
let lod = 0;
let best = 0;
export function setSoldierDetail(fine) {
  best = fine ? 0 : 1;
}
const sides = (n) => (lod === 0 ? n : Math.max(lod === 1 ? 6 : 4, Math.round(n / (lod === 1 ? 2 : 4))));
const rbox = (w, h, d, r = 0.03) => cached(`b${w},${h},${d},${r},${lod}`, () => (lod === 2
  ? new THREE.BoxGeometry(w, h, d)
  : new RoundedBoxGeometry(w, h, d, lod === 0 ? 2 : 1, Math.min(r, w / 2.2, h / 2.2, d / 2.2))));
// A plain block for stitching, webbing and laces.
const chip = (w, h, d) => cached(`q${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const capsule = (r, len) => cached(`c${r},${len},${lod}`, () => new THREE.CapsuleGeometry(r, len, sides(r < 0.02 ? 3 : 7), sides(r < 0.02 ? 9 : 18)));
const ball = (r, phi = Math.PI) => cached(`s${r},${phi},${lod}`, () => new THREE.SphereGeometry(r, sides(r < 0.04 ? 12 : 28), sides(r < 0.04 ? 8 : 18), 0, Math.PI * 2, 0, phi));
const tube = (r1, r2, h, n = 20) => cached(`t${r1},${r2},${h},${n},${lod}`, () => new THREE.CylinderGeometry(r1, r2, h, sides(n)));
const ring = (r, t) => cached(`r${r},${t},${lod}`, () => new THREE.TorusGeometry(r, t, sides(8), sides(32)));
// A clothed limb from y = 0 down to -len, wrinkling where the cloth gathers.
const limb = (top, bottom, len, seed) => cached(`l${top},${bottom},${len},${seed},${lod}`, () => {
  const n = sides(36);
  const points = [new THREE.Vector2(0.001, -len - bottom * 0.6)];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const gather = Math.sin(t * Math.PI) * 0.35 + (t < 0.25 ? 1 - t * 4 : 0) * 0.8 + (t > 0.75 ? t * 4 - 3 : 0);
    const fold = (Math.sin(t * 38 + seed) * 0.6 + Math.sin(t * 17 + seed * 2.3)) * 0.0032 * gather;
    points.push(new THREE.Vector2(bottom + (top - bottom) * t + fold, -len * (1 - t)));
  }
  points.push(new THREE.Vector2(top * 0.75, top * 0.5), new THREE.Vector2(0.001, top * 0.68));
  return new THREE.LatheGeometry(points, sides(28));
});

const joint = (parent, x, y, z) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

// Colour is painted into the vertices, so each joint draws in very few calls.
function painter(team) {
  const u = UNIFORM[team];
  const mats = {
    cloth: new THREE.MeshStandardMaterial({ vertexColors: true, map: weaveTexture(), normalMap: fabricNormal(), roughness: 0.86 }),
    gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, roughnessMap: wearMap(), metalness: 0.75 }),
    skin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }),
    glow: new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team], emissive: TEAM_COLORS[team], emissiveIntensity: 0.8, roughness: 0.4 }),
  };
  // Far off, one plain material does for everything but the team patches.
  if (lod === 2) mats.cloth = mats.gloss = mats.skin = new THREE.MeshStandardMaterial({ vertexColors: true, color: '#c4c4c4', roughness: 0.85 });
  const size = new THREE.Vector3();
  const small = (geo, scale) => {
    if (!geo.boundingBox) geo.computeBoundingBox();
    geo.boundingBox.getSize(size);
    if (scale) size.multiply(new THREE.Vector3(...scale));
    return Math.max(size.x, size.y, size.z) < SMALLEST[lod];
  };
  const colored = new Map();
  const paint = (geo, color) => {
    const key = geo.uuid + color;
    if (!colored.has(key)) {
      const g = geo.clone();
      const c = new THREE.Color(color);
      const n = g.attributes.position.count;
      const data = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) data.set([c.r, c.g, c.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(data, 3));
      colored.set(key, g);
    }
    return colored.get(key);
  };
  // add(parent, geometry, colour or 'glow', position, rotation, scale, material)
  return (parent, geo, color, pos, rot = null, scale = null, mat = 'cloth') => {
    const glow = color === 'glow';
    // The glowing team patches are what you aim by, so they always stay.
    if (!glow && lod > 0 && small(geo, scale)) return;
    const m = new THREE.Mesh(glow ? geo : paint(geo, color), mats[glow ? 'glow' : color === u.skin ? 'skin' : mat]);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    if (scale) m.scale.set(...scale);
    m.castShadow = true;
    parent.add(m);
  };
}

const templates = new Map();
const JOINTS = ['body', 'hips', 'spine', 'neck', 'arms', 'armL', 'armR', 'foreL', 'foreR', 'gunMount', 'hipL', 'kneeL', 'hipR', 'kneeR'];

function assemble(team) {
  const u = UNIFORM[team];
  const add = painter(team);
  const named = (node, name) => {
    node.name = name;
    return node;
  };
  const root = new THREE.Group();
  const body = named(joint(root, 0, 0, 0), 'body');

  const hips = named(joint(body, 0, 0.93, 0), 'hips');
  add(hips, rbox(0.33, 0.17, 0.22, 0.07), u.cloth, [0, -0.01, 0]);
  add(hips, rbox(0.37, 0.065, 0.25, 0.02), u.strap, [0, 0.07, 0]);
  add(hips, rbox(0.06, 0.052, 0.02, 0.008), '#8d949c', [0, 0.07, -0.13], null, null, 'gloss');
  add(hips, chip(0.032, 0.026, 0.006), u.strap, [0, 0.07, -0.142]);
  for (const x of [-0.14, -0.07, 0.07, 0.14]) add(hips, chip(0.022, 0.085, 0.008), u.vest, [x, 0.065, -0.128]);
  for (const [x, z, ry] of [[-0.19, -0.03, 1.57], [0.19, 0.04, 1.57], [-0.08, 0.14, 0]]) {
    const turn = ry ? [0, 0] : [0, 1];
    add(hips, rbox(0.1, 0.11, 0.06, 0.02), u.gear, [x, 0.02, z], [0, ry, 0]);
    add(hips, rbox(0.106, 0.032, 0.068, 0.012), u.strap, [x, 0.066, z], [0, ry, 0]);
    add(hips, chip(0.016, 0.03, 0.01), '#8d949c', [x + turn[0] * 0.035 * Math.sign(x), 0.055, z + turn[1] * 0.035], [0, ry, 0], null, 'gloss');
  }
  // Dump pouch and a sheathed blade.
  add(hips, rbox(0.12, 0.13, 0.07, 0.03), u.gear, [0.09, -0.04, 0.14], [0.12, 0, 0]);
  add(hips, rbox(0.032, 0.14, 0.045, 0.01), '#1c1f24', [-0.2, -0.06, 0.07], [0.15, 0, 0]);
  add(hips, tube(0.012, 0.014, 0.07, 10), u.strap, [-0.2, 0.04, 0.054], [0.15, 0, 0]);

  const spine = named(joint(hips, 0, 0.08, 0), 'spine');
  add(spine, capsule(0.135, 0.08), u.cloth, [0, 0.11, 0], null, [1.1, 1, 0.78]);
  add(spine, rbox(0.42, 0.3, 0.23, 0.1), u.cloth, [0, 0.33, 0]);
  add(spine, ring(0.068, 0.018), u.cloth, [0, 0.515, 0], [1.5708, 0, 0]);
  add(spine, chip(0.008, 0.34, 0.004), u.strap, [0, 0.3, -0.118]);
  // Plate carrier with rows of webbing front, back and sides.
  add(spine, rbox(0.33, 0.31, 0.07, 0.03), u.vest, [0, 0.27, -0.125]);
  add(spine, rbox(0.33, 0.33, 0.06, 0.03), u.vest, [0, 0.29, 0.12]);
  add(spine, rbox(0.4, 0.09, 0.27, 0.035), u.vest, [0, 0.16, 0]);
  for (let row = 0; row < 3; row++) {
    const y = 0.135 + row * 0.028;
    add(spine, chip(0.404, 0.012, 0.274), u.strap, [0, y, 0]);
    for (let i = -3; i <= 3; i++) add(spine, chip(0.006, 0.016, 0.012), u.vest, [i * 0.05, y, -0.142]);
  }
  for (const x of [-0.13, 0.13]) {
    add(spine, rbox(0.07, 0.035, 0.29, 0.015), u.strap, [x, 0.475, 0]);
    add(spine, rbox(0.066, 0.09, 0.022, 0.008), u.vest, [x, 0.43, -0.148]);
    add(spine, rbox(0.05, 0.03, 0.016, 0.005), '#20242a', [x, 0.445, -0.163], null, null, 'gloss');
  }
  // Three magazine pouches, their magazines showing under elastic.
  for (const x of [-0.105, 0, 0.105]) {
    add(spine, rbox(0.085, 0.13, 0.055, 0.015), u.gear, [x, 0.17, -0.185]);
    add(spine, rbox(0.06, 0.055, 0.032, 0.008), '#23272c', [x, 0.252, -0.182], [0.04, 0, 0], null, 'gloss');
    add(spine, chip(0.014, 0.075, 0.008), u.strap, [x, 0.222, -0.214]);
    add(spine, chip(0.03, 0.014, 0.012), u.strap, [x, 0.262, -0.201]);
    for (const dy of [0.135, 0.165]) add(spine, chip(0.088, 0.006, 0.004), u.strap, [x, dy, -0.214]);
  }
  // Admin pouch, its zip, and the team patch.
  add(spine, rbox(0.17, 0.09, 0.04, 0.015), u.gear, [0, 0.34, -0.17]);
  add(spine, chip(0.14, 0.005, 0.004), '#8d949c', [0, 0.37, -0.192], null, null, 'gloss');
  add(spine, rbox(0.09, 0.035, 0.012, 0.004), 'glow', [0, 0.405, -0.163]);
  // Grenades carried on the flanks.
  for (const side of [-1, 1]) {
    add(spine, rbox(0.06, 0.075, 0.07, 0.015), u.gear, [side * 0.213, 0.17, -0.07]);
    add(spine, ball(0.028), '#4c5838', [side * 0.222, 0.22, -0.07], null, [1, 1.2, 1], 'gloss');
    add(spine, tube(0.01, 0.01, 0.02, 10), '#8d949c', [side * 0.222, 0.26, -0.07], null, null, 'gloss');
  }
  // Pack, bedroll, radio and drinking tube.
  add(spine, rbox(0.29, 0.33, 0.13, 0.055), u.gear, [0, 0.28, 0.215]);
  add(spine, rbox(0.2, 0.13, 0.05, 0.02), u.vest, [0, 0.22, 0.29]);
  for (const x of [-0.09, 0.09]) {
    add(spine, chip(0.022, 0.34, 0.006), u.strap, [x, 0.29, 0.283]);
    add(spine, rbox(0.032, 0.024, 0.012, 0.004), '#20242a', [x, 0.35, 0.29], null, null, 'gloss');
    add(spine, ring(0.057, 0.008), u.vest, [x, 0.47, 0.22], [0, 1.5708, 0]);
  }
  add(spine, capsule(0.055, 0.22), u.strap, [0, 0.47, 0.22], [0, 0, 1.5708]);
  add(spine, rbox(0.07, 0.15, 0.05, 0.012), '#20242a', [-0.17, 0.34, 0.18]);
  add(spine, tube(0.012, 0.012, 0.02, 10), '#8d949c', [-0.17, 0.425, 0.18], null, null, 'gloss');
  add(spine, tube(0.004, 0.006, 0.42, 6), '#15181c', [-0.17, 0.62, 0.2], [0.12, 0, 0.08]);
  add(spine, tube(0.009, 0.009, 0.24, 8), '#15181c', [0.165, 0.42, 0.135], [0.5, 0, -0.1]);
  add(spine, rbox(0.18, 0.025, 0.01, 0.003), 'glow', [0, 0.39, 0.283]);

  const neck = named(joint(spine, 0, 0.53, 0), 'neck');
  add(neck, tube(0.055, 0.065, 0.1), u.skin, [0, 0.01, 0]);
  add(neck, ball(0.105), u.skin, [0, 0.125, 0], null, [0.95, 1.12, 1]);
  add(neck, rbox(0.085, 0.05, 0.07, 0.022), u.skin, [0, 0.055, -0.055]);
  add(neck, rbox(0.026, 0.052, 0.032, 0.012), u.skin, [0, 0.112, -0.104], [-0.18, 0, 0]);
  for (const side of [-1, 1]) {
    add(neck, ball(0.028), u.skin, [side * 0.099, 0.115, 0.01], null, [0.42, 1, 0.7]);
    add(neck, chip(0.036, 0.009, 0.012), '#3a2618', [side * 0.036, 0.163, -0.096], [0, 0, side * -0.08]);
    add(neck, ball(0.011), '#e8e2da', [side * 0.034, 0.142, -0.094]);
    add(neck, ball(0.0055), '#1d120b', [side * 0.034, 0.142, -0.104]);
  }
  if (u.head === 'helmet') {
    add(neck, ball(0.135, 1.75), u.gear, [0, 0.155, 0.008], [0.06, 0, 0], [1, 0.95, 1.1]);
    add(neck, ring(0.128, 0.011), u.strap, [0, 0.14, 0.008], [1.63, 0, 0], [1, 1.1, 1]);
    for (const side of [-1, 1]) {
      add(neck, tube(0.045, 0.045, 0.045), u.strap, [side * 0.118, 0.11, 0.015], [0, 0, 1.5708]);
      add(neck, tube(0.028, 0.028, 0.012), '#20242a', [side * 0.145, 0.11, 0.015], [0, 0, 1.5708], null, 'gloss');
      add(neck, rbox(0.012, 0.022, 0.13, 0.005), '#23282e', [side * 0.132, 0.178, 0.012], null, null, 'gloss');
      for (const z of [-0.035, 0.05]) add(neck, tube(0.007, 0.007, 0.006, 10), '#8d949c', [side * 0.14, 0.178, z], [0, 0, 1.5708], null, 'gloss');
      add(neck, chip(0.012, 0.1, 0.014), u.strap, [side * 0.098, 0.065, -0.012], [0.35, 0, side * -0.3]);
    }
    add(neck, rbox(0.05, 0.045, 0.035, 0.01), '#23282e', [0, 0.24, -0.128], null, null, 'gloss');
    add(neck, rbox(0.026, 0.06, 0.012, 0.004), '#8d949c', [0, 0.232, -0.146], null, null, 'gloss');
    add(neck, rbox(0.08, 0.06, 0.04, 0.015), u.strap, [0, 0.19, 0.16]);
    // Headset microphone.
    add(neck, tube(0.0035, 0.0035, 0.12, 6), '#15181c', [-0.09, 0.08, -0.05], [1.1, 0, -0.5]);
    add(neck, ball(0.012), '#15181c', [-0.052, 0.062, -0.105]);
    // Wrap-around visor.
    add(neck, rbox(0.19, 0.052, 0.05, 0.022), '#16283c', [0, 0.14, -0.086], null, null, 'gloss');
    add(neck, chip(0.195, 0.007, 0.02), '#15181c', [0, 0.17, -0.102]);
    add(neck, rbox(0.15, 0.085, 0.07, 0.03), u.vest, [0, 0.055, -0.065]);
    for (let i = -2; i <= 2; i++) add(neck, chip(0.007, 0.04, 0.004), u.strap, [i * 0.018, 0.048, -0.102]);
    add(neck, rbox(0.1, 0.018, 0.01, 0.003), 'glow', [0, 0.215, 0.153]);
  } else {
    // Wrapped headscarf, goggles and a face cover.
    add(neck, ball(0.122, 1.7), u.vest, [0, 0.16, 0.006], [0.1, 0, 0], [1.04, 1, 1.08]);
    add(neck, ring(0.117, 0.022), u.gear, [0, 0.185, 0.005], [1.72, 0, 0], [1, 1.07, 1]);
    add(neck, ring(0.108, 0.016), u.strap, [0, 0.222, 0.012], [1.55, 0.12, 0], [1, 1.06, 1]);
    add(neck, ring(0.082, 0.015), u.vest, [0, 0.255, 0.02], [1.65, -0.1, 0]);
    for (const x of [-0.043, 0.043]) {
      add(neck, tube(0.03, 0.03, 0.035), '#2a1a12', [x, 0.142, -0.1], [1.5708, 0, 0], null, 'gloss');
      add(neck, ring(0.031, 0.006), '#8d949c', [x, 0.142, -0.118], null, null, 'gloss');
    }
    add(neck, chip(0.022, 0.008, 0.012), '#15181c', [0, 0.142, -0.11]);
    add(neck, ring(0.105, 0.009), u.strap, [0, 0.142, 0], [1.5708, 0, 0], [0.97, 1, 1]);
    add(neck, rbox(0.155, 0.1, 0.09, 0.035), u.gear, [0, 0.062, -0.058]);
    for (const dy of [0.04, 0.065, 0.088]) add(neck, chip(0.12, 0.005, 0.004), u.strap, [0, dy, -0.105]);
    add(neck, tube(0.085, 0.105, 0.085), u.gear, [0, 0.012, 0]);
    add(neck, ring(0.092, 0.012), u.vest, [0, 0.028, 0], [1.6, 0, 0]);
    add(neck, rbox(0.09, 0.17, 0.035, 0.015), u.gear, [0.07, -0.02, 0.1], [0.2, 0, -0.15]);
    add(neck, rbox(0.018, 0.08, 0.012, 0.004), 'glow', [0.118, 0.17, 0]);
  }

  // Arms reach forward to hold the weapon; the whole assembly pitches with aim.
  const arms = named(joint(spine, 0, 0.42, 0), 'arms');
  const arm = (side, upperRot, foreRot) => {
    const shoulder = joint(arms, side * 0.26, 0, 0);
    shoulder.rotation.set(...upperRot);
    add(shoulder, ball(0.08), u.cloth, [0, 0, 0]);
    add(shoulder, limb(0.071, 0.054, 0.28, side + 2), u.cloth, [0, 0, 0]);
    add(shoulder, rbox(0.075, 0.13, 0.14, 0.035), u.vest, [side * 0.055, -0.04, 0]);
    add(shoulder, chip(0.082, 0.014, 0.146), u.strap, [side * 0.055, -0.075, 0]);
    add(shoulder, ring(0.063, 0.008), u.strap, [0, -0.17, 0], [1.5708, 0, 0]);
    add(shoulder, rbox(0.008, 0.05, 0.075, 0.003), 'glow', [side * 0.097, -0.035, 0]);
    const elbow = named(joint(shoulder, 0, -0.28, 0), side > 0 ? 'foreR' : 'foreL');
    elbow.rotation.set(...foreRot);
    add(elbow, limb(0.056, 0.045, 0.24, side + 5), u.cloth, [0, 0, 0]);
    add(elbow, rbox(0.085, 0.09, 0.09, 0.035), u.strap, [0, -0.015, 0.025]);
    add(elbow, ring(0.058, 0.007), u.vest, [0, -0.015, 0], [1.5708, 0, 0]);
    add(elbow, tube(0.052, 0.048, 0.055), u.strap, [0, -0.235, 0]);
    // A gloved hand with jointed fingers.
    add(elbow, rbox(0.072, 0.075, 0.055, 0.022), BOOT, [0, -0.295, 0]);
    add(elbow, rbox(0.066, 0.028, 0.012, 0.005), '#15181c', [0, -0.318, 0.029]);
    for (let i = 0; i < 4; i++) {
      const x = -0.026 + i * 0.0172;
      add(elbow, capsule(0.0085, 0.028), BOOT, [x, -0.345, 0.004], [0.25, 0, 0]);
      add(elbow, capsule(0.008, 0.022), BOOT, [x, -0.368, -0.016], [1.15, 0, 0]);
    }
    add(elbow, capsule(0.0115, 0.035), BOOT, [-side * 0.043, -0.302, -0.018], [0.35, 0, -side * 0.45]);
    add(elbow, capsule(0.01, 0.022), BOOT, [-side * 0.03, -0.33, -0.032], [0.9, 0, -side * 0.15]);
    if (side < 0) {
      add(elbow, tube(0.05, 0.05, 0.022), '#15181c', [0, -0.2, 0], null, null, 'gloss');
      add(elbow, rbox(0.04, 0.032, 0.012, 0.005), '#2c4a52', [0, -0.2, 0.052], null, null, 'gloss');
    }
    return shoulder;
  };
  named(arm(1, [0.62, 0, -0.2], [1.15, 0, -0.38]), 'armR');
  named(arm(-1, [1.05, 0, 0.5], [0.62, 0, 0.5]), 'armL');
  named(joint(arms, 0.12, -0.12, -0.3), 'gunMount');

  const leg = (side, suffix) => {
    const hip = named(joint(hips, side * 0.11, -0.05, 0), 'hip' + suffix);
    add(hip, limb(0.096, 0.073, 0.43, side + 9), u.cloth, [0, 0, 0], null, [1, 1, 1.05]);
    // Cargo pocket with a buttoned flap.
    add(hip, rbox(0.06, 0.15, 0.12, 0.025), u.cloth, [side * 0.075, -0.25, 0]);
    add(hip, rbox(0.066, 0.036, 0.128, 0.012), u.cloth, [side * 0.077, -0.175, 0]);
    for (const z of [-0.035, 0.035]) add(hip, tube(0.007, 0.007, 0.006, 8), u.strap, [side * 0.112, -0.18, z], [0, 0, 1.5708]);
    add(hip, ring(0.09, 0.011), u.strap, [0, -0.12, 0], [1.5708, 0, 0]);
    if (side > 0) {
      add(hip, rbox(0.055, 0.17, 0.09, 0.02), u.strap, [0.108, -0.17, -0.01]);
      add(hip, rbox(0.035, 0.07, 0.055, 0.012), '#1c1f24', [0.111, -0.07, -0.02], null, null, 'gloss');
      add(hip, rbox(0.03, 0.035, 0.07, 0.01), '#1c1f24', [0.111, -0.045, 0.005], null, null, 'gloss');
      add(hip, chip(0.02, 0.09, 0.04), u.vest, [0.1, -0.05, -0.01]);
    }
    const knee = named(joint(hip, 0, -0.43, 0), 'knee' + suffix);
    add(knee, limb(0.073, 0.062, 0.33, side + 13), u.cloth, [0, 0, 0]);
    // Strapped knee pad with a hard cap.
    add(knee, rbox(0.115, 0.13, 0.06, 0.03), u.vest, [0, -0.015, -0.072]);
    add(knee, ball(0.046), u.strap, [0, -0.015, -0.094], null, [1.05, 1.2, 0.45], 'gloss');
    for (const y of [0.028, -0.055]) add(knee, ring(0.074, 0.007), u.strap, [0, y, 0], [1.5708, 0, 0]);
    // Laced boot: gathered trouser, ankle, toe cap and lugged sole.
    add(knee, ring(0.067, 0.016), u.cloth, [0, -0.285, 0], [1.5708, 0, 0]);
    add(knee, tube(0.067, 0.074, 0.11), BOOT, [0, -0.345, 0]);
    add(knee, ring(0.068, 0.006), '#141312', [0, -0.295, 0], [1.5708, 0, 0]);
    add(knee, rbox(0.135, 0.095, 0.2, 0.045), BOOT, [0, -0.398, -0.025]);
    add(knee, ball(0.068), BOOT, [0, -0.412, -0.112], null, [0.99, 0.66, 1.15]);
    for (let i = 0; i < 4; i++) {
      const y = -0.31 - i * 0.024;
      const z = -0.07 - Math.max(0, i - 2) * 0.02;
      for (const tilt of [-0.28, 0.28]) add(knee, chip(0.062, 0.0065, 0.006), '#8a8378', [0, y, z - 0.004], [0, 0, tilt]);
    }
    add(knee, rbox(0.148, 0.03, 0.29, 0.012), '#141312', [0, -0.447, -0.052]);
    for (let i = 0; i < 6; i++) add(knee, chip(0.152, 0.012, 0.018), '#0c0b0a', [0, -0.458, -0.175 + i * 0.048]);
    add(knee, rbox(0.142, 0.035, 0.07, 0.012), '#141312', [0, -0.425, 0.07]);
  };
  leg(-1, 'L');
  leg(1, 'R');
  return mergeByMaterial(root);
}

function template(team, level) {
  const key = `${team}:${level}`;
  if (!templates.has(key)) {
    lod = level;
    templates.set(key, assemble(team));
    lod = 0;
  }
  return templates.get(key);
}

const meshesByJoint = (root) => JOINTS.map((name) => root.getObjectByName(name).children.filter((c) => c.isMesh));

// Everyone but your own body is skinned: one mesh per material for the whole
// soldier, each vertex pinned to its joint. A soldier then costs as many draw
// calls as there are materials, not joints times materials.
const skins = new Map();
function skin(team, level) {
  const key = `${team}:${level}`;
  if (!skins.has(key)) {
    const source = template(team, level);
    const byMaterial = new Map();
    JOINTS.forEach((name, bone) => {
      for (const m of source.getObjectByName(name).children) {
        if (!m.isMesh) continue;
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        for (const extra of Object.keys(g.attributes)) {
          if (!['position', 'normal', 'uv', 'color'].includes(extra) || (extra === 'color' && !m.material.vertexColors)) g.deleteAttribute(extra);
        }
        m.updateMatrix();
        g.applyMatrix4(m.matrix);
        const count = g.attributes.position.count;
        const index = new Uint16Array(count * 4);
        const weight = new Float32Array(count * 4);
        for (let i = 0; i < count; i++) {
          index[i * 4] = bone;
          weight[i * 4] = 1;
        }
        g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
        g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
        if (!byMaterial.has(m.material)) byMaterial.set(m.material, []);
        byMaterial.get(m.material).push(g);
      }
    });
    skins.set(key, [...byMaterial].map(([material, parts]) => ({ material, geometry: mergeGeometries(parts, false) })));
  }
  return skins.get(key);
}

// The bare joints of a soldier, with the skeleton that skins hang on.
const frames = new Map();
function skeletonOf(team) {
  if (!frames.has(team)) {
    const bare = template(team, best).clone(true);
    const meshes = [];
    bare.traverse((o) => o.isMesh && meshes.push(o));
    for (const m of meshes) m.removeFromParent();
    frames.set(team, bare);
  }
  const root = frames.get(team).clone(true);
  const bones = JOINTS.map((name) => root.getObjectByName(name));
  return { root, skeleton: new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())) };
}

const UNMOVED = new THREE.Matrix4();
// Wide enough for any pose, lying down included.
const REACH = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.2);

function dress(root, skeleton, team, level) {
  return skin(team, level).map(({ geometry, material }) => {
    const m = new THREE.SkinnedMesh(geometry, material);
    m.castShadow = true;
    m.boundingSphere = REACH.clone();
    m.bind(skeleton, UNMOVED);
    root.add(m);
    return m;
  });
}

// One of each level for both teams, so their shaders can be built up front.
export function soldierSamples() {
  const group = new THREE.Group();
  for (const team of [0, 1]) {
    for (let level = best; level < SMALLEST.length; level++) {
      const { root, skeleton } = skeletonOf(team);
      dress(root, skeleton, team, level);
      group.add(root, template(team, level).clone(true));
    }
  }
  return group;
}

// A stand-in for a gun that is only a few pixels long.
const farGunGeo = new THREE.BoxGeometry(0.06, 0.09, 1);
const farGunMat = new THREE.MeshStandardMaterial({ color: '#25282c', roughness: 0.6, metalness: 0.4 });
function farGun(muzzle) {
  const group = new THREE.Group();
  const m = new THREE.Mesh(farGunGeo, farGunMat);
  m.scale.z = Math.abs(muzzle) + 0.2;
  m.position.set(0, 0.02, muzzle / 2 + 0.1);
  group.add(m);
  group.userData.muzzle = muzzle;
  return group;
}

// A figure of a dozen blocks for soldiers only a few pixels tall, with the team
// patches kept bright. All of one team draw in two calls.
function figure(team) {
  const u = UNIFORM[team];
  const parts = [[], []];
  const add = (w, h, d, colour, x, y, z, glow = 0) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.deleteAttribute('uv');
    g.translate(x, y, z);
    const c = new THREE.Color(colour).multiplyScalar(glow ? 1 : 0.75);
    const data = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < data.length; i += 3) data.set([c.r, c.g, c.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(data, 3));
    parts[glow].push(g);
  };
  for (const side of [-1, 1]) {
    add(0.17, 0.9, 0.2, u.cloth, side * 0.11, 0.45, 0);
    add(0.12, 0.52, 0.14, u.cloth, side * 0.3, 1.2, -0.08);
  }
  add(0.42, 0.62, 0.28, u.vest, 0, 1.2, 0);
  add(0.2, 0.22, 0.22, u.skin, 0, 1.63, 0);
  add(0.27, 0.13, 0.28, u.gear, 0, 1.77, 0);
  add(0.06, 0.09, 0.72, '#25282c', 0.08, 1.25, -0.4);
  add(0.17, 0.09, 0.03, TEAM_COLORS[team], 0, 1.4, -0.15, 1);
  add(0.22, 0.06, 0.03, TEAM_COLORS[team], 0, 1.4, 0.15, 1);
  const merged = parts.map((list) => mergeGeometries(list, false));
  return mergeGeometries(merged, true);
}

export class Crowd {
  constructor(team, count) {
    const materials = [
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
      new THREE.MeshStandardMaterial({ vertexColors: true, emissive: TEAM_COLORS[team], emissiveIntensity: 0.8 }),
    ];
    this.mesh = new THREE.InstancedMesh(figure(team), materials, count);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.at = new THREE.Object3D();
  }

  clear() {
    this.mesh.count = 0;
  }

  add(pos, yaw, height) {
    this.at.position.copy(pos);
    this.at.rotation.y = yaw;
    this.at.scale.y = height / 1.8;
    this.at.updateMatrix();
    this.mesh.setMatrixAt(this.mesh.count++, this.at.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    for (const m of this.mesh.material) m.dispose();
    this.mesh.dispose();
  }
}

export class SoldierModel {
  // `plain` keeps a separate mesh on every joint, so that parts can be hidden.
  constructor(team, { plain = false } = {}) {
    this.team = team;
    this.best = best;
    this.lod = best;
    // The meshes worn, for every level used so far.
    this.sets = [];
    if (plain) {
      this.root = template(team, best).clone(true);
      this.sets[best] = meshesByJoint(this.root);
    } else {
      const { root, skeleton } = skeletonOf(team);
      this.root = root;
      this.skeleton = skeleton;
      this.sets[best] = dress(root, skeleton, team, best);
    }
    for (const name of JOINTS) this[name] = this.root.getObjectByName(name);
    this.legL = { hip: this.hipL, knee: this.kneeL };
    this.legR = { hip: this.hipR, knee: this.kneeR };
    this.guns = new Map();
    this.phase = 0;
    this.crouch = 0;
    this.moveAmp = 0;
    this.flinch = 0;
    this.recoil = 0;
    this.slide = 0;
    this.handling = 0;
    this.time = 0;
    this.seed = Math.random() * 6;
  }

  // Swaps the meshes on the same skeleton, so the pose carries over.
  setLod(level) {
    level = Math.max(level, this.best);
    if (level === this.lod) return;
    if (this.skeleton) {
      for (const m of this.sets[this.lod]) this.root.remove(m);
      if (this.sets[level]) this.root.add(...this.sets[level]);
      else this.sets[level] = dress(this.root, this.skeleton, this.team, level);
    } else {
      this.sets[level] ||= meshesByJoint(template(this.team, level).clone(true));
      JOINTS.forEach((name, i) => {
        for (const m of this.sets[this.lod][i]) this[name].remove(m);
        for (const m of this.sets[level][i]) this[name].add(m);
      });
    }
    this.lod = level;
    shade(this.root);
  }

  dispose() {
    this.skeleton?.dispose();
  }

  setWeapon(id, attach = {}) {
    const far = this.lod === 2 && id !== 'knife';
    const key = id + Object.values(attach).join() + far;
    if (this.weaponKey === key) return;
    this.weaponKey = key;
    if (this.gun) this.gunMount.remove(this.gun);
    if (!this.guns.has(key)) {
      let g = buildGun(id, attach, true);
      if (far) g = farGun(g.userData.muzzle ?? -0.5);
      g.traverse((o) => (o.castShadow = true));
      this.guns.set(key, g);
    }
    this.gun = this.guns.get(key);
    this.gunMount.add(this.gun);
    shade(this.gun);
  }

  muzzleWorld(out) {
    this.root.updateWorldMatrix(true, true);
    return out.set(0, 0.05, this.gun?.userData.muzzle ?? -0.5).applyMatrix4(this.gunMount.matrixWorld);
  }

  update(s, pos, dt) {
    if (s.meleeT > 0) this.setWeapon('knife');
    else this.setWeapon(s.weapon.def.id, s.weapon.def.attach);
    this.root.position.set(pos.x, pos.y, pos.z);
    this.root.rotation.y = s.yaw;

    const vx = s.vel.x;
    const vz = s.vel.z;
    const speed = Math.hypot(vx, vz);
    // Movement direction relative to facing, for leg swing.
    const rel = speed > 0.2 ? wrapAngle(Math.atan2(-vx, -vz) - s.yaw) : 0;
    const forward = Math.cos(rel);
    const side = -Math.sin(rel);
    this.moveAmp = damp(this.moveAmp, s.onGround ? Math.min(1, speed / 4.5) : 0.15, 10, dt);
    this.phase += dt * (2.2 + speed * 1.7) * (forward < -0.3 ? -1 : 1);
    this.crouch = damp(this.crouch, s.crouching ? 1 : 0, 12, dt);
    this.flinch = damp(this.flinch, 0, 8, dt);
    this.recoil = damp(this.recoil, 0, 18, dt);

    const c = this.crouch;
    this.slide = damp(this.slide, s.sliding > 0 ? 1 : 0, 14, dt);
    this.time += dt;
    const amp = this.moveAmp * (s.sprinting ? 1.05 : 0.65) * (1 - this.slide);
    const swing = Math.sin(this.phase * 2.1);
    const air = s.onGround ? 0 : 1;

    this.hips.position.y = 0.93 - c * 0.38 - Math.abs(Math.cos(this.phase * 2.1)) * 0.045 * this.moveAmp;
    const pitch = clamp(s.pitch, -1.2, 1.2);
    const breathe = Math.sin(this.time * 2.1 + this.seed) * 0.012 * (1 - this.moveAmp);
    this.hips.rotation.y = swing * 0.09 * this.moveAmp;
    this.spine.rotation.set(-c * 0.28 * (1 - this.slide) + this.slide * 0.45 - (s.sprinting ? 0.22 : 0) + pitch * 0.35 + this.flinch * 0.2 + breathe, -side * 0.15 * this.moveAmp - swing * 0.09 * this.moveAmp, side * -0.05 * this.moveAmp);
    this.neck.rotation.x = pitch * 0.4 + c * 0.24;
    this.arms.rotation.x = pitch * 0.65 + c * 0.2 - (s.sprinting ? 0.5 : 0) + this.recoil * 0.12 - (s.reloading > 0 ? 0.45 : 0);
    this.arms.rotation.y = s.sprinting ? 0.55 : 0;
    this.arms.position.z = this.recoil * 0.04;
    // The support hand leaves the gun to swap magazines or throw.
    this.handling = damp(this.handling, s.reloading > 0 || s.throwing > 0 ? 1 : 0, 10, dt);
    const work = this.handling * (0.7 + Math.sin(this.time * 9) * 0.3);
    this.armL.rotation.set(1.05 - work * 0.75 + (s.throwing > 0 ? 1.4 : 0) * this.handling, 0, 0.5 - work * 0.35);
    this.foreL.rotation.set(0.62 + work * 0.9, 0, 0.5 - work * 0.3);

    const legs = [
      [this.legL, swing, 1],
      [this.legR, -swing, -1],
    ];
    for (const [leg, w, dir] of legs) {
      leg.hip.rotation.x = w * amp * Math.max(0.25, Math.abs(forward)) + c * (dir > 0 ? 1.35 : 0.5) + air * (dir > 0 ? 0.7 : 0.2);
      leg.hip.rotation.z = w * amp * side * 0.35;
      leg.knee.rotation.x = -Math.max(0, Math.cos(this.phase * 2.1) * dir) * amp * 1.5 - c * (dir > 0 ? 1.75 : 1.6) - air * 0.8 - 0.06;
      // Sliding puts one leg out in front.
      leg.hip.rotation.x = lerp(leg.hip.rotation.x, dir > 0 ? 1.55 : 1.15, this.slide);
      leg.knee.rotation.x = lerp(leg.knee.rotation.x, dir > 0 ? -0.15 : -1.5, this.slide);
    }
    this.dropping(s.air);
  }

  // Spread flat in freefall, hanging upright under a parachute.
  dropping(air) {
    const flat = air && !air.chute ? 1.15 : 0;
    this.body.rotation.x = -flat;
    // Tipped about the waist rather than the feet.
    this.body.position.set(0, 0.93 * (1 - Math.cos(flat)), 0.93 * Math.sin(flat));
    if (!air) return;
    const kick = Math.sin(this.time * 7 + this.seed) * 0.08;
    if (flat) {
      this.armL.rotation.set(0.9, 0, -0.9);
      this.foreL.rotation.set(0.5, 0, 0);
      this.arms.rotation.set(0.7, 0, 0);
    } else this.arms.rotation.x = 1.2;
    for (const [leg, side] of [[this.legL, -1], [this.legR, 1]]) {
      leg.hip.rotation.set((flat ? 0.15 : 0.25) + kick * side, 0, side * (flat ? 0.3 : 0.08));
      leg.knee.rotation.x = flat ? -0.7 : -0.45;
    }
  }
}

// A falling body left behind when a soldier dies.
const SIDEWAYS = new THREE.Vector3(1, 0, 0);

export class Corpse {
  constructor(model, away, level = 1) {
    // A body may be walked up to later, so it gets a middling level of detail.
    const { root, skeleton } = skeletonOf(model.team);
    dress(root, skeleton, model.team, Math.max(level, model.best));
    this.group = root;
    this.skeleton = skeleton;
    root.position.copy(model.root.position);
    root.quaternion.copy(model.root.quaternion);
    // It falls from the pose the soldier died in.
    for (const name of JOINTS) {
      const node = root.getObjectByName(name);
      node.position.copy(model[name].position);
      node.quaternion.copy(model[name].quaternion);
    }
    this.t = 0;
    // Topple away from the shot, around the feet.
    const local = away ? wrapAngle(Math.atan2(-away.x, -away.z) - this.group.rotation.y) : Math.PI;
    this.axis = new THREE.Vector3(-Math.cos(local), 0, Math.sin(local)).normalize();
    this.body = this.group.getObjectByName('body');
    // Where each joint ends up once the muscles let go.
    const r = () => Math.random() - 0.5;
    const pose = {
      spine: [r() * 0.5, r() * 0.4, r() * 0.3], neck: [r(), r(), r() * 0.6], arms: [r() * 0.5, 0, r() * 0.3],
      armL: [0.3 + r(), 0, -0.9 + r()], armR: [0.3 + r(), 0, 0.9 + r()], foreL: [0.4 + r(), 0, 0], foreR: [0.4 + r(), 0, 0],
      hipL: [r() * 0.9, 0, -0.2 + r() * 0.3], hipR: [r() * 0.9, 0, 0.2 + r() * 0.3], kneeL: [-Math.random() * 1.1, 0, 0], kneeR: [-Math.random() * 1.1, 0, 0],
    };
    this.joints = Object.entries(pose).map(([name, to]) => {
      const node = this.group.getObjectByName(name);
      return { node, from: node.quaternion.clone(), to: new THREE.Quaternion().setFromEuler(new THREE.Euler(...to)) };
    });
    this.hips = this.group.getObjectByName('hips');
    this.hipsY = this.hips.position.y;
    this.legs = this.joints.filter((j) => /^(hip|knee)/.test(j.node.name));
    this.bend = new THREE.Quaternion();
  }

  dispose() {
    this.skeleton.dispose();
  }

  update(dt) {
    this.t += dt;
    // The knees give way first, then the body goes over, faster as it falls.
    const k = Math.min(1, Math.max(0, this.t - 0.1) / 0.55);
    const e = k ** 2.2;
    const buckle = Math.sin(Math.min(1, this.t / 0.6) * Math.PI);
    // A small bounce as the body lands.
    const bounce = this.t > 0.65 && this.t < 0.9 ? Math.sin(((this.t - 0.65) / 0.25) * Math.PI) * 0.07 : 0;
    this.body.quaternion.setFromAxisAngle(this.axis, e * 1.52 - bounce);
    this.body.position.y = e * 0.14 + bounce * 0.3;
    this.hips.position.y = lerp(this.hipsY, 0.9, e) - buckle * 0.17;
    const limp = Math.min(1, this.t / 0.45);
    for (const j of this.joints) j.node.quaternion.slerpQuaternions(j.from, j.to, limp);
    for (const j of this.legs) {
      this.bend.setFromAxisAngle(SIDEWAYS, buckle * (j.node.name[0] === 'k' ? -1.1 : 0.55));
      j.node.quaternion.multiply(this.bend);
    }
    if (this.t > 5) this.group.position.y -= dt * 0.25;
    return this.t < 7;
  }
}
