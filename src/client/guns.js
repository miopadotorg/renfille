// Weapon models: bevelled side profiles, machined tubes and the small fittings
// on top. The barrel points down -Z and the grip sits at the origin. userData
// holds the muzzle, sight height and moving parts.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeByMaterial } from './merge.js';
import { wearMap } from './textures.js';

const mats = {};
function mat(color, metalness = 0.6, roughness = 0.42) {
  const key = color + metalness + roughness;
  // Scratches and handling wear vary the roughness across each part.
  return (mats[key] ||= new THREE.MeshStandardMaterial({ color, metalness, roughness: Math.min(1, roughness * 1.25), roughnessMap: wearMap() }));
}
const STEEL = () => mat('#5c636d', 0.75, 0.34);
const DARK = () => mat('#2e3238', 0.55, 0.46);
const POLY = () => mat('#3c4148', 0.2, 0.68);
const TAN = () => mat('#8f7a58', 0.25, 0.62);
const WOOD = () => mat('#8a5a34', 0.05, 0.6);
const OLIVE = () => mat('#5d6647', 0.3, 0.55);
const GLOW = () => (mats.glow ||= new THREE.MeshBasicMaterial({ color: '#ff3b30' }));

function part(group, geo, material, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  group.add(m);
  return m;
}
// Set while building the lighter models that other soldiers carry.
let lite = false;

const box = (g, w, h, d, material, x, y, z, rx, ry, rz) =>
  part(g, new RoundedBoxGeometry(w, h, d, lite ? 1 : 3, Math.min(w, h, d) * 0.22), material, x, y, z, rx, ry, rz);
const tube = (g, r, len, material, x, y, z, seg = 40) =>
  part(g, new THREE.CylinderGeometry(r, r, len, lite ? 10 : seg), material, x, y, z, Math.PI / 2);

// A part cut from its side view: points are [z, y], given a width and a bevel.
function plate(g, points, width, material, x = 0, bevel = 0.0045) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const b = Math.min(bevel, width * 0.3);
  const depth = width - b * 2;
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: lite ? 1 : 4, curveSegments: lite ? 4 : 12 });
  geo.rotateY(-Math.PI / 2);
  geo.translate(depth / 2, 0, 0);
  const smooth = toCreasedNormals(geo, 0.7);
  geo.dispose();
  return part(g, smooth, material, x, 0, 0);
}

// An accessory rail: a spine with its row of cross slots.
function rail(g, from, to, y, material = DARK()) {
  box(g, 0.022, 0.006, to - from, material, 0, y - 0.006, (from + to) / 2);
  if (lite) return void box(g, 0.028, 0.006, to - from, material, 0, y, (from + to) / 2);
  for (let z = from + 0.006; z < to - 0.004; z += 0.0105) box(g, 0.03, 0.007, 0.0056, material, 0, y, z);
}

// A screw or pin head on both flanks.
function pins(g, x, y, z, r = 0.0055) {
  if (lite) return;
  for (const side of [-1, 1]) {
    part(g, new THREE.CylinderGeometry(r, r, 0.004, 20), STEEL(), side * x, y, z, 0, 0, Math.PI / 2);
    part(g, new THREE.CylinderGeometry(r * 0.45, r * 0.45, 0.0048, 6), DARK(), side * x, y, z, 0, 0, Math.PI / 2);
  }
}

// A row of dark cooling slots on both flanks.
function vents(g, x, y, from, count, step, w = 0.022, h = 0.008) {
  for (let i = 0; i < count; i++) for (const side of [-1, 1]) box(g, 0.004, h, w, DARK(), side * x, y, from - i * step);
}

// A barrel with its gas block and a ported muzzle.
function barrel(g, r, from, to, y) {
  tube(g, r, from - to, STEEL(), 0, y, (from + to) / 2);
  tube(g, r * 1.35, 0.012, DARK(), 0, y, from - 0.02);
  tube(g, r * 1.55, 0.05, DARK(), 0, y, to + 0.02);
  for (let i = 0; i < 3; i++) box(g, r * 3.3, r * 0.6, 0.006, STEEL(), 0, y, to + 0.006 + i * 0.013);
  tube(g, r * 0.55, 0.008, mat('#08090a', 0.1, 0.9), 0, y, to - 0.006, 24);
}

function trigger(g, z = -0.035) {
  part(g, new THREE.TorusGeometry(0.027, 0.0036, 10, 32, Math.PI), DARK(), 0, -0.012, z - 0.004, 0, Math.PI / 2, Math.PI);
  box(g, 0.008, 0.028, 0.007, STEEL(), 0, -0.015, z + 0.004, -0.3);
}

function ironSights(g, y, front, rear) {
  box(g, 0.006, 0.032, 0.008, DARK(), 0, y - 0.016, front);
  box(g, 0.004, 0.006, 0.006, GLOW(), 0, y - 0.002, front + 0.002);
  for (const x of [-0.016, 0.016]) box(g, 0.012, 0.026, 0.012, DARK(), x, y - 0.01, rear);
  box(g, 0.046, 0.008, 0.014, DARK(), 0, y - 0.024, rear);
}

function reflex(g, y, z) {
  box(g, 0.05, 0.016, 0.07, DARK(), 0, y - 0.04, z);
  for (const x of [-0.028, 0.028]) box(g, 0.006, 0.058, 0.026, DARK(), x, y - 0.004, z - 0.02);
  box(g, 0.062, 0.007, 0.026, DARK(), 0, y + 0.028, z - 0.02);
  part(g, new THREE.CircleGeometry(0.0022, 16), GLOW(), 0, y, z - 0.02);
  for (const x of [-0.028, 0.028]) part(g, new THREE.CylinderGeometry(0.006, 0.006, 0.008, 20), STEEL(), x * 1.15, y - 0.03, z + 0.012, 0, 0, Math.PI / 2);
  box(g, 0.034, 0.012, 0.03, DARK(), 0, y - 0.03, z + 0.016);
  const lens = new THREE.MeshBasicMaterial({ color: '#8fd0ff', transparent: true, opacity: 0.07, depthWrite: false });
  part(g, new THREE.PlaneGeometry(0.052, 0.05), lens, 0, y, z - 0.021);
}

function scope(g, y, z, len, r) {
  tube(g, r, len, DARK(), 0, y, z, 48);
  tube(g, r * 1.4, len * 0.18, DARK(), 0, y, z - len * 0.52, 48);
  tube(g, r * 1.25, len * 0.16, DARK(), 0, y, z + len * 0.5, 48);
  for (const dz of [-len * 0.61, -len * 0.43, len * 0.42, len * 0.575]) tube(g, r * (dz < 0 ? 1.46 : 1.31), 0.006, STEEL(), 0, y, z + dz, 48);
  // Adjustment turrets.
  part(g, new THREE.CylinderGeometry(r * 0.5, r * 0.5, r * 0.9, 24), DARK(), 0, y + r, z);
  part(g, new THREE.CylinderGeometry(r * 0.56, r * 0.56, r * 0.25, 24), STEEL(), 0, y + r * 1.45, z);
  part(g, new THREE.CylinderGeometry(r * 0.5, r * 0.5, r * 0.9, 24), DARK(), r, y, z, 0, 0, Math.PI / 2);
  for (const dz of [-len * 0.22, len * 0.22]) box(g, 0.022, 0.05, 0.02, STEEL(), 0, y - r - 0.012, z + dz);
  const lens = new THREE.MeshStandardMaterial({ color: '#203a55', metalness: 0.9, roughness: 0.08, emissive: '#0b1c33' });
  part(g, new THREE.CircleGeometry(r * 1.15, 48), lens, 0, y, z + len * 0.585);
}

// Fits the chosen optic and returns the height of its sight line.
function sights(g, attach, base, at) {
  const pick = !attach.optic || attach.optic === 'stock' ? base : attach.optic;
  if (pick === 'reflex') {
    reflex(g, at.rail + 0.058, at.z);
    return at.rail + 0.058;
  }
  if (pick === 'x4') {
    scope(g, at.rail + 0.046, at.z, 0.18, 0.024);
    return at.rail + 0.046;
  }
  ironSights(g, at.rail + 0.04, at.front, at.rear);
  return at.rail + 0.04;
}

const grip = (g, material = POLY()) => {
  plate(g, [[-0.03, 0.004], [0.03, 0.004], [0.048, -0.03], [0.07, -0.112], [0.062, -0.122], [0.02, -0.122], [0.012, -0.108], [0.0, -0.05], [-0.016, -0.028]], 0.038, material, 0, 0.009);
  for (let i = 0; i < 6; i++) box(g, 0.04, 0.004, 0.032, DARK(), 0, -0.042 - i * 0.012, 0.018 + i * 0.0036, 0.32);
  trigger(g);
};

const builders = {
  harrier(g, attach) {
    // Upper and lower receivers.
    plate(g, [[0.11, 0.038], [0.11, 0.08], [0.09, 0.09], [-0.22, 0.09], [-0.23, 0.08], [-0.23, 0.038]], 0.056, DARK());
    plate(g, [[0.11, 0.038], [-0.22, 0.038], [-0.22, -0.002], [-0.185, -0.012], [-0.1, -0.012], [-0.075, -0.006], [0.03, -0.006], [0.08, 0.004], [0.11, 0.016]], 0.05, STEEL());
    box(g, 0.004, 0.02, 0.07, STEEL(), 0.03, 0.063, -0.08);
    box(g, 0.005, 0.014, 0.062, mat('#0c0d0f', 0.5, 0.6), 0.031, 0.062, -0.08);
    box(g, 0.012, 0.016, 0.026, STEEL(), 0.036, 0.07, 0.02);
    box(g, 0.05, 0.01, 0.022, DARK(), 0, 0.083, 0.115);
    pins(g, 0.026, 0.026, -0.17);
    pins(g, 0.026, 0.022, 0.07);
    pins(g, 0.026, 0.014, -0.035, 0.007);
    rail(g, -0.22, 0.1, 0.095);
    // Eight-sided handguard with slots.
    part(g, new THREE.CylinderGeometry(0.042, 0.042, 0.25, 8), TAN(), 0, 0.044, -0.355, Math.PI / 2, Math.PI / 8);
    part(g, new THREE.CylinderGeometry(0.046, 0.046, 0.018, 8), DARK(), 0, 0.044, -0.232, Math.PI / 2, Math.PI / 8);
    vents(g, 0.039, 0.044, -0.27, 4, 0.052, 0.03, 0.01);
    vents(g, 0.029, 0.015, -0.27, 4, 0.052);
    rail(g, -0.47, -0.24, 0.092);
    barrel(g, 0.012, -0.47, -0.7, 0.045);
    box(g, 0.028, 0.05, 0.022, DARK(), 0, 0.055, -0.49);
    // Stock on its buffer tube.
    tube(g, 0.019, 0.12, STEEL(), 0, 0.05, 0.16);
    plate(g, [[0.17, 0.072], [0.31, 0.066], [0.335, 0.052], [0.34, -0.05], [0.31, -0.062], [0.27, -0.046], [0.22, 0.012], [0.17, 0.024]], 0.046, TAN(), 0, 0.01);
    plate(g, [[0.335, 0.058], [0.352, 0.05], [0.356, -0.054], [0.336, -0.062]], 0.052, POLY());
    box(g, 0.05, 0.012, 0.045, DARK(), 0, -0.002, 0.27, 0.72);
    grip(g);
    const magazine = new THREE.Group();
    plate(magazine, [[-0.175, 0.002], [-0.106, 0.002], [-0.11, -0.055], [-0.124, -0.112], [-0.146, -0.166], [-0.214, -0.144], [-0.194, -0.096], [-0.18, -0.048]], 0.032, DARK());
    plate(magazine, [[-0.142, -0.164], [-0.15, -0.178], [-0.222, -0.155], [-0.214, -0.143]], 0.038, POLY());
    for (const z of [-0.128, -0.158]) for (const side of [-1, 1]) box(magazine, 0.004, 0.1, 0.008, STEEL(), side * 0.016, -0.075, z - 0.005, -0.2);
    g.add(magazine);
    const sight = sights(g, attach, 'reflex', { rail: 0.09, z: -0.05, front: -0.43, rear: 0.06 });
    return { muzzle: -0.71, sight, mag: magazine, fore: -0.33, bore: 0.045 };
  },
  sparrow(g, attach) {
    plate(g, [[0.09, -0.006], [0.09, 0.08], [0.07, 0.095], [-0.18, 0.095], [-0.22, 0.075], [-0.22, 0.012], [-0.17, -0.008], [-0.11, -0.012], [-0.06, -0.004]], 0.056, POLY(), 0, 0.01);
    rail(g, -0.18, 0.07, 0.1);
    vents(g, 0.028, 0.05, -0.12, 4, 0.024, 0.012, 0.026);
    box(g, 0.004, 0.018, 0.05, mat('#0c0d0f', 0.5, 0.6), 0.029, 0.066, -0.04);
    box(g, 0.01, 0.014, 0.02, STEEL(), 0.032, 0.072, 0.03);
    pins(g, 0.028, 0.02, -0.15);
    pins(g, 0.028, 0.03, 0.055);
    tube(g, 0.026, 0.1, DARK(), 0, 0.045, -0.26);
    for (let i = 0; i < 5; i++) tube(g, 0.029, 0.007, STEEL(), 0, 0.045, -0.23 - i * 0.016);
    barrel(g, 0.01, -0.3, -0.4, 0.045);
    // Wire stock.
    for (const x of [-0.022, 0.022]) tube(g, 0.005, 0.19, STEEL(), x, 0.058, 0.18, 16);
    plate(g, [[0.255, 0.07], [0.28, 0.066], [0.286, -0.032], [0.262, -0.038]], 0.056, DARK());
    grip(g);
    plate(g, [[-0.215, 0.008], [-0.17, 0.008], [-0.166, -0.07], [-0.2, -0.076]], 0.032, POLY(), 0, 0.008);
    const magazine = new THREE.Group();
    plate(magazine, [[-0.112, 0], [-0.068, 0], [-0.074, -0.192], [-0.122, -0.19]], 0.03, STEEL());
    plate(magazine, [[-0.068, -0.188], [-0.068, -0.204], [-0.128, -0.202], [-0.126, -0.188]], 0.036, POLY());
    for (let i = 0; i < 5; i++) for (const side of [-1, 1]) box(magazine, 0.003, 0.006, 0.016, DARK(), side * 0.015, -0.05 - i * 0.03, -0.094);
    g.add(magazine);
    const sight = sights(g, attach, 'iron', { rail: 0.1, z: -0.06, front: -0.2, rear: 0.05 });
    return { muzzle: -0.41, sight, mag: magazine, fore: -0.2, bore: 0.045 };
  },
  mauler(g, attach) {
    plate(g, [[0.11, -0.005], [0.11, 0.06], [0.08, 0.082], [-0.16, 0.082], [-0.17, 0.07], [-0.17, -0.005]], 0.058, DARK(), 0, 0.01);
    box(g, 0.004, 0.028, 0.1, mat('#0c0d0f', 0.5, 0.6), 0.03, 0.05, -0.05);
    pins(g, 0.029, 0.012, -0.12);
    pins(g, 0.029, 0.02, 0.07);
    barrel(g, 0.017, -0.17, -0.64, 0.062);
    tube(g, 0.016, 0.4, DARK(), 0, 0.018, -0.37);
    tube(g, 0.019, 0.02, STEEL(), 0, 0.018, -0.575);
    box(g, 0.04, 0.07, 0.022, DARK(), 0, 0.04, -0.55);
    // Ventilated rib along the top of the barrel.
    box(g, 0.01, 0.004, 0.44, STEEL(), 0, 0.085, -0.39);
    for (let z = -0.19; z > -0.6; z -= 0.045) box(g, 0.008, 0.008, 0.008, DARK(), 0, 0.08, z);
    const pump = new THREE.Group();
    tube(pump, 0.033, 0.17, WOOD(), 0, 0.018, -0.36, 48);
    for (let i = 0; i < 9; i++) tube(pump, 0.0345, 0.007, mat('#5c3a22', 0.05, 0.6), 0, 0.018, -0.3 - i * 0.015, 48);
    for (const z of [-0.272, -0.448]) tube(pump, 0.031, 0.01, DARK(), 0, 0.018, z, 48);
    g.add(pump);
    plate(g, [[0.105, 0.045], [0.19, 0.022], [0.36, 0.024], [0.368, -0.07], [0.34, -0.08], [0.17, -0.05], [0.12, -0.03], [0.095, -0.006]], 0.046, WOOD(), 0, 0.012);
    plate(g, [[0.362, 0.03], [0.382, 0.026], [0.39, -0.076], [0.368, -0.082]], 0.052, DARK());
    // Spare shells on the receiver.
    for (let i = 0; i < 5; i++) {
      part(g, new THREE.CylinderGeometry(0.0095, 0.0095, 0.05, 20), mat('#a8322a', 0.1, 0.55), -0.037, 0.035, -0.11 + i * 0.024);
      part(g, new THREE.CylinderGeometry(0.01, 0.01, 0.012, 20), mat('#c9a14a', 0.85, 0.3), -0.037, 0.008, -0.11 + i * 0.024);
    }
    grip(g, WOOD());
    const sight = sights(g, attach, 'iron', { rail: 0.068, z: -0.04, front: -0.6, rear: 0.02 });
    return { muzzle: -0.64, sight, pump, fore: -0.36, bore: 0.062 };
  },
  longbow(g) {
    plate(g, [[0.12, -0.004], [0.12, 0.062], [0.1, 0.072], [-0.26, 0.072], [-0.28, 0.058], [-0.28, 0.0], [-0.24, -0.01], [-0.04, -0.01]], 0.056, OLIVE(), 0, 0.01);
    rail(g, -0.24, 0.08, 0.079);
    vents(g, 0.028, 0.032, -0.17, 4, 0.027, 0.018, 0.012);
    pins(g, 0.028, 0.012, -0.08);
    pins(g, 0.028, 0.018, 0.08);
    barrel(g, 0.015, -0.28, -0.78, 0.045);
    for (let i = 0; i < 6; i++) tube(g, 0.019, 0.008, DARK(), 0, 0.045, -0.31 - i * 0.022);
    plate(g, [[-0.755, 0.07], [-0.86, 0.066], [-0.86, 0.024], [-0.755, 0.02]], 0.042, DARK());
    vents(g, 0.021, 0.045, -0.78, 3, 0.025, 0.012, 0.022);
    // Thumbhole stock with an adjustable cheek rest.
    plate(g, [[0.12, 0.062], [0.4, 0.052], [0.41, -0.07], [0.36, -0.08], [0.25, -0.04], [0.14, -0.036], [0.1, -0.006]], 0.05, OLIVE(), 0, 0.012);
    plate(g, [[0.16, 0.06], [0.175, 0.092], [0.31, 0.09], [0.325, 0.056]], 0.044, POLY(), 0, 0.012);
    plate(g, [[0.402, 0.058], [0.426, 0.052], [0.432, -0.07], [0.408, -0.082]], 0.056, DARK());
    for (const z of [0.2, 0.28]) tube(g, 0.005, 0.03, STEEL(), 0, 0.058, z, 12);
    grip(g, OLIVE());
    const magazine = new THREE.Group();
    plate(magazine, [[-0.175, 0], [-0.085, 0], [-0.092, -0.08], [-0.17, -0.076]], 0.038, DARK());
    for (const side of [-1, 1]) box(magazine, 0.003, 0.05, 0.01, STEEL(), side * 0.019, -0.04, -0.13);
    g.add(magazine);
    const bolt = new THREE.Group();
    tube(bolt, 0.012, 0.09, STEEL(), 0.03, 0.06, 0.02);
    part(bolt, new THREE.CylinderGeometry(0.005, 0.005, 0.045, 16), STEEL(), 0.05, 0.052, 0.035, 0, 0, 1.2);
    part(bolt, new THREE.SphereGeometry(0.018, 24, 18), DARK(), 0.072, 0.043, 0.038);
    g.add(bolt);
    for (const x of [-0.035, 0.035]) {
      tube(g, 0.006, 0.2, STEEL(), x, -0.006, -0.42, 16);
      tube(g, 0.009, 0.02, DARK(), x, -0.006, -0.52, 16);
    }
    box(g, 0.085, 0.016, 0.02, DARK(), 0, -0.004, -0.33);
    scope(g, 0.135, -0.07, 0.3, 0.028);
    return { muzzle: -0.86, sight: 0.135, mag: magazine, bolt, fore: -0.3, bore: 0.045 };
  },
  kite(g, attach) {
    plate(g, [[0.11, 0.0], [0.11, 0.06], [0.08, 0.075], [-0.25, 0.075], [-0.26, 0.06], [-0.26, -0.004], [-0.2, -0.012], [0.03, -0.008]], 0.056, TAN(), 0, 0.01);
    rail(g, -0.25, 0.08, 0.082);
    box(g, 0.004, 0.02, 0.08, mat('#0c0d0f', 0.5, 0.6), 0.029, 0.045, -0.09);
    box(g, 0.012, 0.014, 0.03, STEEL(), 0.034, 0.055, -0.01);
    pins(g, 0.028, 0.012, -0.2);
    pins(g, 0.028, 0.02, 0.07);
    plate(g, [[-0.26, 0.068], [-0.46, 0.06], [-0.47, 0.044], [-0.47, 0.008], [-0.44, 0.0], [-0.26, 0.002]], 0.058, DARK(), 0, 0.012);
    vents(g, 0.029, 0.034, -0.29, 5, 0.034, 0.02, 0.012);
    barrel(g, 0.013, -0.46, -0.8, 0.042);
    plate(g, [[0.11, 0.055], [0.34, 0.05], [0.356, 0.03], [0.36, -0.06], [0.33, -0.07], [0.2, -0.016], [0.11, 0.004]], 0.048, TAN(), 0, 0.012);
    plate(g, [[0.354, 0.056], [0.376, 0.05], [0.38, -0.064], [0.358, -0.072]], 0.054, DARK());
    grip(g, TAN());
    const magazine = new THREE.Group();
    plate(magazine, [[-0.17, 0.0], [-0.087, 0.0], [-0.096, -0.132], [-0.182, -0.122]], 0.034, DARK());
    for (let i = 0; i < 3; i++) for (const side of [-1, 1]) box(magazine, 0.003, 0.008, 0.06, STEEL(), side * 0.017, -0.035 - i * 0.032, -0.134 - i * 0.003);
    g.add(magazine);
    const sight = sights(g, attach, 'x4', { rail: 0.08, z: -0.06, front: -0.45, rear: 0.06 });
    return { muzzle: -0.81, sight, mag: magazine, fore: -0.34, bore: 0.042 };
  },
  bulwark(g, attach) {
    plate(g, [[0.14, -0.018], [0.14, 0.08], [0.11, 0.1], [-0.24, 0.1], [-0.27, 0.08], [-0.27, -0.01], [-0.22, -0.022], [0.06, -0.022]], 0.078, DARK(), 0, 0.012);
    rail(g, -0.22, 0.12, 0.108);
    box(g, 0.005, 0.03, 0.09, mat('#0c0d0f', 0.5, 0.6), 0.041, 0.05, -0.05);
    box(g, 0.016, 0.018, 0.04, STEEL(), 0.048, 0.062, 0.03);
    pins(g, 0.039, 0.0, -0.2, 0.007);
    pins(g, 0.039, 0.0, 0.09, 0.007);
    plate(g, [[-0.27, 0.06], [-0.47, 0.055], [-0.48, 0.02], [-0.47, -0.006], [-0.27, -0.008]], 0.074, OLIVE(), 0, 0.016);
    vents(g, 0.037, 0.024, -0.3, 5, 0.036, 0.022, 0.014);
    barrel(g, 0.018, -0.45, -0.8, 0.055);
    for (let i = 0; i < 8; i++) tube(g, 0.026, 0.006, STEEL(), 0, 0.055, -0.5 - i * 0.022);
    // Carrying handle.
    for (const z of [-0.33, -0.43]) box(g, 0.01, 0.055, 0.01, DARK(), 0, 0.085, z);
    tube(g, 0.01, 0.12, POLY(), 0, 0.115, -0.38, 20);
    plate(g, [[0.14, 0.07], [0.37, 0.066], [0.38, -0.06], [0.33, -0.068], [0.2, -0.024], [0.14, -0.018]], 0.056, OLIVE(), 0, 0.012);
    plate(g, [[0.374, 0.074], [0.402, 0.068], [0.41, -0.072], [0.384, -0.08]], 0.064, DARK());
    grip(g);
    const magazine = new THREE.Group();
    box(magazine, 0.11, 0.12, 0.13, OLIVE(), -0.015, -0.085, -0.13);
    box(magazine, 0.116, 0.02, 0.136, DARK(), -0.015, -0.035, -0.13);
    for (let i = 0; i < 4; i++) box(magazine, 0.115, 0.08, 0.008, OLIVE(), -0.015, -0.095, -0.175 + i * 0.03);
    for (let i = 0; i < 6; i++) part(magazine, new THREE.CylinderGeometry(0.006, 0.006, 0.05, 12), mat('#c9a14a', 0.85, 0.3), -0.02 - i * 0.002, -0.02 + Math.sin(i) * 0.004, -0.165 + i * 0.013, 0, 0, Math.PI / 2);
    g.add(magazine);
    for (const x of [-0.045, 0.045]) tube(g, 0.007, 0.24, STEEL(), x, -0.014, -0.55, 16);
    const sight = sights(g, attach, 'reflex', { rail: 0.11, z: -0.04, front: -0.3, rear: 0.08 });
    return { muzzle: -0.81, sight, mag: magazine, fore: -0.37, bore: 0.055 };
  },
  pike(g) {
    const slide = new THREE.Group();
    plate(slide, [[0.034, 0.028], [0.034, 0.062], [0.024, 0.07], [-0.156, 0.07], [-0.172, 0.056], [-0.172, 0.028]], 0.036, STEEL(), 0, 0.007);
    for (let i = 0; i < 6; i++) box(slide, 0.038, 0.036, 0.0035, DARK(), 0, 0.047, -0.004 + i * 0.0065);
    box(slide, 0.003, 0.016, 0.04, mat('#0c0d0f', 0.5, 0.6), 0.019, 0.056, -0.07);
    ironSights(slide, 0.092, -0.16, 0.015);
    g.add(slide);
    plate(g, [[0.028, 0.03], [-0.165, 0.03], [-0.165, 0.006], [-0.09, -0.002], [-0.05, 0.0], [0.02, -0.004], [0.046, 0.022]], 0.032, POLY(), 0, 0.007);
    for (let i = 0; i < 3; i++) box(g, 0.03, 0.004, 0.006, DARK(), 0, 0.004, -0.155 + i * 0.016);
    pins(g, 0.016, 0.016, -0.06, 0.004);
    tube(g, 0.009, 0.03, DARK(), 0, 0.046, -0.18, 24);
    tube(g, 0.005, 0.006, mat('#08090a', 0.1, 0.9), 0, 0.046, -0.196, 20);
    box(g, 0.008, 0.016, 0.016, STEEL(), 0, 0.056, 0.043, -0.5);
    grip(g);
    const magazine = new THREE.Group();
    plate(magazine, [[0.012, -0.108], [0.066, -0.108], [0.074, -0.132], [0.02, -0.136]], 0.034, DARK());
    g.add(magazine);
    return { muzzle: -0.2, sight: 0.092, mag: magazine, slide, fore: null, bore: 0.045 };
  },
  knife(g) {
    const blade = mat('#c9d1da', 0.9, 0.25);
    plate(g, [[-0.04, 0.042], [-0.2, 0.044], [-0.255, 0.024], [-0.22, 0.004], [-0.15, -0.004], [-0.04, -0.002]], 0.008, blade, 0, 0.0028);
    box(g, 0.01, 0.006, 0.13, STEEL(), 0, 0.03, -0.11);
    for (let i = 0; i < 6; i++) box(g, 0.01, 0.008, 0.005, DARK(), 0, 0.045, -0.05 - i * 0.01);
    plate(g, [[-0.046, 0.058], [-0.03, 0.058], [-0.03, -0.018], [-0.046, -0.018]], 0.018, DARK());
    plate(g, [[-0.03, 0.038], [0.07, 0.034], [0.084, 0.024], [0.082, 0.004], [0.068, -0.004], [0.04, 0.004], [0.018, -0.004], [-0.03, 0.0]], 0.026, POLY(), 0, 0.008);
    pins(g, 0.013, 0.018, 0.0, 0.0045);
    pins(g, 0.013, 0.018, 0.05, 0.0045);
    return { muzzle: -0.25, sight: 0, fore: null };
  },
};

const templates = new Map();
const MOVING = ['mag', 'pump', 'bolt', 'slide'];

// Each variant is assembled once; copies share its geometry.
export function buildGun(id, attach = {}, light = false) {
  const key = id + JSON.stringify(attach) + light;
  if (!templates.has(key)) {
    lite = light;
    templates.set(key, assemble(id, attach));
    lite = false;
  }
  const { group, info } = templates.get(key);
  const g = group.clone(true);
  g.userData = { ...info };
  for (const part of MOVING) if (info[part]) g.userData[part] = g.getObjectByName(part);
  return g;
}

function assemble(id, attach) {
  const g = new THREE.Group();
  const info = (builders[id] || builders.harrier)(g, attach);
  if (attach.muzzle === 'suppressor') {
    tube(g, 0.026, 0.17, DARK(), 0, info.bore, info.muzzle - 0.07);
    info.muzzle -= 0.15;
  } else if (attach.muzzle === 'compensator') {
    box(g, 0.044, 0.044, 0.07, STEEL(), 0, info.bore, info.muzzle - 0.02);
    for (const dz of [-0.01, 0.015]) box(g, 0.048, 0.012, 0.01, DARK(), 0, info.bore + 0.018, info.muzzle - 0.02 + dz);
    info.muzzle -= 0.055;
  }
  if (info.mag && attach.mag === 'extended') info.mag.scale.y = 1.32;
  if (info.mag && attach.mag === 'fast') box(info.mag, 0.048, 0.024, 0.09, TAN(), 0, -0.07, -0.13);
  if (attach.grip === 'foregrip' && info.fore !== null) {
    box(g, 0.032, 0.095, 0.036, POLY(), 0, -0.045, info.fore + 0.02, -0.12);
  }
  for (const part of MOVING) if (info[part]) info[part].name = part;
  mergeByMaterial(g);
  return { group: g, info: { id, ...info } };
}

export function grenadeModel(kind) {
  const g = new THREE.Group();
  const cyl = (r1, r2, h, material, y, seg = 32) => part(g, new THREE.CylinderGeometry(r1, r2, h, seg), material, 0, y, 0);
  if (kind === 'frag') {
    const shell = mat('#4c5838', 0.4, 0.55);
    part(g, new THREE.SphereGeometry(0.072, 40, 28), shell, 0, 0, 0).scale.set(1, 1.12, 1);
    // The grooves that break the casing into fragments.
    for (const y of [-0.035, 0, 0.035]) part(g, new THREE.TorusGeometry(Math.sqrt(0.072 ** 2 - (y / 1.12) ** 2), 0.0035, 8, 48), DARK(), 0, y, 0, Math.PI / 2);
    for (let i = 0; i < 4; i++) part(g, new THREE.TorusGeometry(0.0722, 0.003, 8, 48), DARK(), 0, 0, 0, 0, (i * Math.PI) / 4).scale.set(1, 1.12, 1);
    cyl(0.026, 0.03, 0.035, STEEL(), 0.088);
    cyl(0.018, 0.018, 0.022, DARK(), 0.115);
  } else {
    cyl(0.05, 0.05, 0.14, mat(kind === 'flash' ? '#9aa2ac' : '#54615c', 0.6, 0.4), 0, 40);
    for (const y of [-0.068, 0.068]) cyl(0.054, 0.054, 0.012, DARK(), y, 40);
    cyl(0.052, 0.052, 0.022, mat(kind === 'flash' ? '#e8c53a' : '#7fd0c0', 0.2, 0.6), 0.03, 40);
    cyl(0.022, 0.022, 0.035, STEEL(), 0.09, 20);
  }
  // Safety lever and pull ring.
  part(g, new THREE.BoxGeometry(0.016, 0.1, 0.005), STEEL(), 0, 0.055, 0.055, 0.22);
  part(g, new THREE.TorusGeometry(0.019, 0.0028, 8, 28), STEEL(), 0.028, 0.115, 0);
  return g;
}
