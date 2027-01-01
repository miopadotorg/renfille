// Weapon models built from primitives. The barrel points down -Z and the grip
// sits at the origin. userData holds the muzzle, sight height and moving parts.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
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
const box = (g, w, h, d, material, x, y, z, rx, ry, rz) =>
  part(g, new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.16), material, x, y, z, rx, ry, rz);
const tube = (g, r, len, material, x, y, z, seg = 12) =>
  part(g, new THREE.CylinderGeometry(r, r, len, seg), material, x, y, z, Math.PI / 2);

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
  part(g, new THREE.CircleGeometry(0.0022, 10), GLOW(), 0, y, z - 0.02);
  const lens = new THREE.MeshBasicMaterial({ color: '#8fd0ff', transparent: true, opacity: 0.07, depthWrite: false });
  part(g, new THREE.PlaneGeometry(0.052, 0.05), lens, 0, y, z - 0.021);
}

function scope(g, y, z, len, r) {
  tube(g, r, len, DARK(), 0, y, z, 18);
  tube(g, r * 1.4, len * 0.18, DARK(), 0, y, z - len * 0.52, 18);
  tube(g, r * 1.25, len * 0.16, DARK(), 0, y, z + len * 0.5, 18);
  for (const dz of [-len * 0.22, len * 0.22]) box(g, 0.022, 0.05, 0.02, STEEL(), 0, y - r - 0.012, z + dz);
  const lens = new THREE.MeshStandardMaterial({ color: '#203a55', metalness: 0.9, roughness: 0.08, emissive: '#0b1c33' });
  part(g, new THREE.CircleGeometry(r * 1.15, 18), lens, 0, y, z + len * 0.585);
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
  box(g, 0.042, 0.12, 0.055, material, 0, -0.055, 0.012, 0.32);
  box(g, 0.01, 0.012, 0.07, DARK(), 0, -0.03, -0.045);
  box(g, 0.006, 0.026, 0.008, STEEL(), 0, -0.014, -0.03, -0.25);
};

const builders = {
  harrier(g, attach) {
    box(g, 0.062, 0.085, 0.34, DARK(), 0, 0.035, -0.06);
    box(g, 0.05, 0.028, 0.32, STEEL(), 0, 0.088, -0.07);
    box(g, 0.07, 0.07, 0.24, TAN(), 0, 0.038, -0.34);
    for (let i = 0; i < 5; i++) box(g, 0.073, 0.012, 0.018, DARK(), 0, 0.038, -0.26 - i * 0.04);
    tube(g, 0.013, 0.22, STEEL(), 0, 0.045, -0.55);
    tube(g, 0.021, 0.07, DARK(), 0, 0.045, -0.66);
    box(g, 0.05, 0.09, 0.2, TAN(), 0, 0.012, 0.22);
    box(g, 0.056, 0.12, 0.03, POLY(), 0, 0.0, 0.33);
    grip(g);
    const magazine = new THREE.Group();
    box(magazine, 0.038, 0.09, 0.075, DARK(), 0, -0.05, -0.14, -0.12);
    box(magazine, 0.038, 0.085, 0.072, DARK(), 0, -0.122, -0.158, -0.34);
    g.add(magazine);
    box(g, 0.02, 0.018, 0.05, STEEL(), 0.038, 0.07, 0.02);
    const sight = sights(g, attach, 'reflex', { rail: 0.09, z: -0.05, front: -0.43, rear: 0.06 });
    return { muzzle: -0.71, sight, mag: magazine, fore: -0.33, bore: 0.045 };
  },
  sparrow(g, attach) {
    box(g, 0.062, 0.095, 0.3, POLY(), 0, 0.035, -0.07);
    box(g, 0.05, 0.024, 0.28, DARK(), 0, 0.093, -0.07);
    tube(g, 0.027, 0.12, DARK(), 0, 0.045, -0.27);
    tube(g, 0.012, 0.09, STEEL(), 0, 0.045, -0.36);
    box(g, 0.012, 0.012, 0.2, STEEL(), 0.022, 0.05, 0.17);
    box(g, 0.012, 0.012, 0.2, STEEL(), -0.022, 0.05, 0.17);
    box(g, 0.05, 0.11, 0.025, DARK(), 0, 0.02, 0.27);
    grip(g);
    box(g, 0.036, 0.09, 0.04, POLY(), 0, -0.03, -0.19, -0.2);
    const magazine = new THREE.Group();
    box(magazine, 0.034, 0.18, 0.052, STEEL(), 0, -0.1, -0.09, -0.05);
    g.add(magazine);
    const sight = sights(g, attach, 'iron', { rail: 0.1, z: -0.06, front: -0.2, rear: 0.05 });
    return { muzzle: -0.41, sight, mag: magazine, fore: -0.2, bore: 0.045 };
  },
  mauler(g, attach) {
    box(g, 0.065, 0.09, 0.28, DARK(), 0, 0.035, -0.03);
    tube(g, 0.019, 0.46, STEEL(), 0, 0.062, -0.4);
    tube(g, 0.017, 0.4, DARK(), 0, 0.018, -0.37);
    const pump = new THREE.Group();
    box(pump, 0.062, 0.062, 0.17, WOOD(), 0, 0.018, -0.36);
    for (let i = 0; i < 4; i++) box(pump, 0.066, 0.066, 0.012, DARK(), 0, 0.018, -0.31 - i * 0.032);
    g.add(pump);
    box(g, 0.052, 0.085, 0.24, WOOD(), 0, -0.002, 0.24, 0.1);
    box(g, 0.056, 0.11, 0.028, DARK(), 0, -0.016, 0.37);
    grip(g, WOOD());
    const sight = sights(g, attach, 'iron', { rail: 0.068, z: -0.04, front: -0.6, rear: 0.02 });
    return { muzzle: -0.64, sight, pump, fore: -0.36, bore: 0.062 };
  },
  longbow(g) {
    box(g, 0.06, 0.08, 0.4, OLIVE(), 0, 0.03, -0.08);
    tube(g, 0.016, 0.52, STEEL(), 0, 0.045, -0.52);
    box(g, 0.042, 0.042, 0.09, DARK(), 0, 0.045, -0.8);
    box(g, 0.055, 0.1, 0.3, OLIVE(), 0, 0.0, 0.25);
    box(g, 0.05, 0.035, 0.16, POLY(), 0, 0.068, 0.23);
    box(g, 0.062, 0.13, 0.03, DARK(), 0, -0.012, 0.415);
    grip(g, OLIVE());
    const magazine = new THREE.Group();
    box(magazine, 0.042, 0.08, 0.09, DARK(), 0, -0.04, -0.13);
    g.add(magazine);
    const bolt = new THREE.Group();
    tube(bolt, 0.012, 0.09, STEEL(), 0.03, 0.06, 0.02);
    part(bolt, new THREE.SphereGeometry(0.018, 10, 8), STEEL(), 0.07, 0.045, 0.04);
    g.add(bolt);
    for (const x of [-0.035, 0.035]) tube(g, 0.006, 0.2, STEEL(), x, -0.006, -0.42);
    scope(g, 0.135, -0.07, 0.3, 0.028);
    return { muzzle: -0.86, sight: 0.135, mag: magazine, bolt, fore: -0.3, bore: 0.045 };
  },
  kite(g, attach) {
    box(g, 0.06, 0.082, 0.36, TAN(), 0, 0.034, -0.07);
    box(g, 0.062, 0.06, 0.22, DARK(), 0, 0.034, -0.36);
    tube(g, 0.014, 0.3, STEEL(), 0, 0.042, -0.6);
    tube(g, 0.022, 0.08, DARK(), 0, 0.042, -0.76);
    box(g, 0.052, 0.095, 0.24, TAN(), 0, 0.006, 0.23);
    box(g, 0.056, 0.12, 0.028, DARK(), 0, -0.006, 0.36);
    grip(g, TAN());
    const magazine = new THREE.Group();
    box(magazine, 0.04, 0.12, 0.085, DARK(), 0, -0.07, -0.13, -0.08);
    g.add(magazine);
    const sight = sights(g, attach, 'x4', { rail: 0.08, z: -0.06, front: -0.45, rear: 0.06 });
    return { muzzle: -0.81, sight, mag: magazine, fore: -0.34, bore: 0.042 };
  },
  bulwark(g, attach) {
    box(g, 0.084, 0.11, 0.4, DARK(), 0, 0.035, -0.06);
    box(g, 0.07, 0.03, 0.34, STEEL(), 0, 0.103, -0.07);
    box(g, 0.082, 0.074, 0.22, OLIVE(), 0, 0.028, -0.37);
    tube(g, 0.018, 0.3, STEEL(), 0, 0.055, -0.62);
    tube(g, 0.03, 0.09, DARK(), 0, 0.055, -0.76);
    box(g, 0.058, 0.11, 0.24, OLIVE(), 0, 0.01, 0.26);
    box(g, 0.062, 0.14, 0.03, DARK(), 0, -0.004, 0.39);
    grip(g);
    const magazine = new THREE.Group();
    box(magazine, 0.11, 0.12, 0.13, OLIVE(), -0.015, -0.085, -0.13);
    box(magazine, 0.112, 0.02, 0.132, DARK(), -0.015, -0.035, -0.13);
    g.add(magazine);
    for (const x of [-0.045, 0.045]) tube(g, 0.007, 0.24, STEEL(), x, -0.01, -0.52);
    const sight = sights(g, attach, 'reflex', { rail: 0.11, z: -0.04, front: -0.3, rear: 0.08 });
    return { muzzle: -0.81, sight, mag: magazine, fore: -0.37, bore: 0.055 };
  },
  pike(g) {
    const slide = new THREE.Group();
    box(slide, 0.036, 0.045, 0.2, STEEL(), 0, 0.045, -0.07);
    for (let i = 0; i < 4; i++) box(slide, 0.039, 0.04, 0.006, DARK(), 0, 0.045, 0.0 + i * 0.012);
    ironSights(slide, 0.092, -0.16, 0.015);
    g.add(slide);
    box(g, 0.032, 0.028, 0.18, POLY(), 0, 0.012, -0.065);
    tube(g, 0.009, 0.03, DARK(), 0, 0.045, -0.18);
    grip(g);
    const magazine = new THREE.Group();
    box(magazine, 0.03, 0.04, 0.045, DARK(), 0, -0.115, 0.035, 0.32);
    g.add(magazine);
    return { muzzle: -0.2, sight: 0.092, mag: magazine, slide, fore: null, bore: 0.045 };
  },
  knife(g) {
    box(g, 0.01, 0.045, 0.2, mat('#c9d1da', 0.9, 0.25), 0, 0.02, -0.15);
    box(g, 0.012, 0.07, 0.02, DARK(), 0, 0.02, -0.04);
    box(g, 0.028, 0.038, 0.11, POLY(), 0, 0.018, 0.025);
    return { muzzle: -0.25, sight: 0, fore: null };
  },
};

const templates = new Map();
const MOVING = ['mag', 'pump', 'bolt', 'slide'];

// Each variant is assembled once; copies share its geometry.
export function buildGun(id, attach = {}) {
  const key = id + JSON.stringify(attach);
  if (!templates.has(key)) templates.set(key, assemble(id, attach));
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
  if (kind === 'frag') {
    part(g, new THREE.SphereGeometry(0.075, 12, 10), mat('#4c5838', 0.4, 0.55), 0, 0, 0);
    part(g, new THREE.CylinderGeometry(0.028, 0.028, 0.05, 8), STEEL(), 0, 0.08, 0);
  } else {
    part(g, new THREE.CylinderGeometry(0.05, 0.05, 0.14, 12), mat(kind === 'flash' ? '#9aa2ac' : '#54615c', 0.6, 0.4), 0, 0, 0);
    part(g, new THREE.CylinderGeometry(0.052, 0.052, 0.022, 12), mat(kind === 'flash' ? '#e8c53a' : '#7fd0c0', 0.2, 0.6), 0, 0.03, 0);
    part(g, new THREE.CylinderGeometry(0.022, 0.022, 0.035, 8), STEEL(), 0, 0.09, 0);
  }
  return g;
}
