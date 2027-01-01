// Articulated soldier models with procedural animation.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildGun } from './guns.js';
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
const rbox = (w, h, d, r = 0.03) => cached(`b${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.2, h / 2.2, d / 2.2)));
const capsule = (r, len) => cached(`c${r},${len}`, () => new THREE.CapsuleGeometry(r, len, 4, 10));
const ball = (r, phi = Math.PI) => cached(`s${r},${phi}`, () => new THREE.SphereGeometry(r, 18, 12, 0, Math.PI * 2, 0, phi));
const tube = (r1, r2, h, n = 10) => cached(`t${r1},${r2},${h}`, () => new THREE.CylinderGeometry(r1, r2, h, n));
const ring = (r, t) => cached(`r${r},${t}`, () => new THREE.TorusGeometry(r, t, 6, 20));

const joint = (parent, x, y, z) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

// Colour is painted into the vertices, so each joint draws in very few calls.
function painter(team) {
  const mats = {
    cloth: new THREE.MeshStandardMaterial({ vertexColors: true, map: weaveTexture(), normalMap: fabricNormal(), roughness: 0.86 }),
    gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, roughnessMap: wearMap(), metalness: 0.75 }),
    glow: new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team], emissive: TEAM_COLORS[team], emissiveIntensity: 0.8, roughness: 0.4 }),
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
    const m = new THREE.Mesh(glow ? geo : paint(geo, color), mats[glow ? 'glow' : mat]);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    if (scale) m.scale.set(...scale);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
}

const templates = [null, null];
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
  add(hips, rbox(0.05, 0.05, 0.02, 0.008), '#8d949c', [0, 0.07, -0.13], null, null, 'gloss');
  for (const [x, z, ry] of [[-0.19, -0.03, 1.57], [0.19, 0.04, 1.57], [-0.08, 0.14, 0]]) add(hips, rbox(0.1, 0.11, 0.06, 0.02), u.gear, [x, 0.02, z], [0, ry, 0]);

  const spine = named(joint(hips, 0, 0.08, 0), 'spine');
  add(spine, capsule(0.135, 0.08), u.cloth, [0, 0.11, 0], null, [1.1, 1, 0.78]);
  add(spine, rbox(0.42, 0.3, 0.23, 0.1), u.cloth, [0, 0.33, 0]);
  // Plate carrier, pouches and straps.
  add(spine, rbox(0.33, 0.31, 0.07, 0.03), u.vest, [0, 0.27, -0.125]);
  add(spine, rbox(0.33, 0.33, 0.06, 0.03), u.vest, [0, 0.29, 0.12]);
  add(spine, rbox(0.4, 0.09, 0.27, 0.035), u.vest, [0, 0.16, 0]);
  for (const x of [-0.13, 0.13]) add(spine, rbox(0.07, 0.035, 0.29, 0.015), u.strap, [x, 0.475, 0]);
  for (const x of [-0.105, 0, 0.105]) {
    add(spine, rbox(0.085, 0.13, 0.055, 0.015), u.gear, [x, 0.17, -0.185]);
    add(spine, rbox(0.075, 0.03, 0.06, 0.01), u.strap, [x, 0.23, -0.188]);
  }
  add(spine, rbox(0.17, 0.09, 0.04, 0.015), u.gear, [0, 0.34, -0.17]);
  add(spine, rbox(0.09, 0.035, 0.012, 0.004), 'glow', [0, 0.405, -0.163]);
  // Pack, bedroll and radio.
  add(spine, rbox(0.29, 0.33, 0.13, 0.055), u.gear, [0, 0.28, 0.215]);
  add(spine, rbox(0.2, 0.13, 0.05, 0.02), u.vest, [0, 0.22, 0.29]);
  add(spine, capsule(0.055, 0.22), u.strap, [0, 0.47, 0.22], [0, 0, 1.5708]);
  add(spine, rbox(0.07, 0.15, 0.05, 0.012), '#20242a', [-0.17, 0.34, 0.18]);
  add(spine, tube(0.004, 0.006, 0.42, 5), '#15181c', [-0.17, 0.62, 0.2], [0.12, 0, 0.08]);
  add(spine, rbox(0.18, 0.025, 0.01, 0.003), 'glow', [0, 0.39, 0.283]);

  const neck = named(joint(spine, 0, 0.53, 0), 'neck');
  add(neck, tube(0.055, 0.065, 0.1), u.skin, [0, 0.01, 0]);
  add(neck, ball(0.105), u.skin, [0, 0.125, 0], null, [0.95, 1.12, 1]);
  add(neck, rbox(0.03, 0.05, 0.035, 0.012), u.skin, [0, 0.11, -0.105]);
  if (u.head === 'helmet') {
    add(neck, ball(0.135, 1.75), u.gear, [0, 0.155, 0.008], [0.06, 0, 0], [1, 0.95, 1.1]);
    add(neck, ring(0.128, 0.011), u.strap, [0, 0.14, 0.008], [1.63, 0, 0], [1, 1.1, 1]);
    for (const x of [-0.118, 0.118]) add(neck, tube(0.045, 0.045, 0.045, 12), u.strap, [x, 0.11, 0.015], [0, 0, 1.5708]);
    add(neck, rbox(0.05, 0.045, 0.035, 0.01), '#23282e', [0, 0.24, -0.128], null, null, 'gloss');
    // Wrap-around visor.
    add(neck, rbox(0.19, 0.052, 0.05, 0.022), '#16283c', [0, 0.14, -0.086], null, null, 'gloss');
    add(neck, rbox(0.15, 0.085, 0.07, 0.03), u.vest, [0, 0.055, -0.065]);
    add(neck, rbox(0.1, 0.018, 0.01, 0.003), 'glow', [0, 0.215, 0.153]);
  } else {
    // Wrapped headscarf, goggles and a face cover.
    add(neck, ball(0.122, 1.7), u.vest, [0, 0.16, 0.006], [0.1, 0, 0], [1.04, 1, 1.08]);
    add(neck, ring(0.117, 0.022), u.gear, [0, 0.185, 0.005], [1.72, 0, 0], [1, 1.07, 1]);
    for (const x of [-0.043, 0.043]) add(neck, tube(0.03, 0.03, 0.035, 12), '#2a1a12', [x, 0.142, -0.1], [1.5708, 0, 0], null, 'gloss');
    add(neck, ring(0.105, 0.009), u.strap, [0, 0.142, 0], [1.5708, 0, 0], [0.97, 1, 1]);
    add(neck, rbox(0.155, 0.1, 0.09, 0.035), u.gear, [0, 0.062, -0.058]);
    add(neck, tube(0.085, 0.105, 0.085, 14), u.gear, [0, 0.012, 0]);
    add(neck, rbox(0.09, 0.17, 0.035, 0.015), u.gear, [0.07, -0.02, 0.1], [0.2, 0, -0.15]);
    add(neck, rbox(0.018, 0.08, 0.012, 0.004), 'glow', [0.118, 0.17, 0]);
  }

  // Arms reach forward to hold the weapon; the whole assembly pitches with aim.
  const arms = named(joint(spine, 0, 0.42, 0), 'arms');
  const arm = (side, upperRot, foreRot) => {
    const shoulder = joint(arms, side * 0.26, 0, 0);
    shoulder.rotation.set(...upperRot);
    add(shoulder, ball(0.085), u.cloth, [0, 0, 0]);
    add(shoulder, capsule(0.062, 0.2), u.cloth, [0, -0.14, 0]);
    add(shoulder, rbox(0.075, 0.13, 0.14, 0.035), u.vest, [side * 0.052, -0.04, 0]);
    add(shoulder, rbox(0.008, 0.05, 0.075, 0.003), 'glow', [side * 0.094, -0.045, 0]);
    const elbow = named(joint(shoulder, 0, -0.28, 0), side > 0 ? 'foreR' : 'foreL');
    elbow.rotation.set(...foreRot);
    add(elbow, capsule(0.052, 0.19), u.cloth, [0, -0.125, 0]);
    add(elbow, rbox(0.085, 0.09, 0.09, 0.035), u.strap, [0, -0.015, 0.02]);
    add(elbow, tube(0.052, 0.048, 0.06), u.strap, [0, -0.24, 0]);
    add(elbow, rbox(0.075, 0.1, 0.06, 0.025), BOOT, [0, -0.31, 0]);
    add(elbow, rbox(0.028, 0.055, 0.028, 0.012), BOOT, [-side * 0.045, -0.3, -0.015], [0, 0, side * 0.5]);
    add(elbow, rbox(0.068, 0.04, 0.05, 0.015), BOOT, [0, -0.365, -0.01], [0.5, 0, 0]);
    return shoulder;
  };
  named(arm(1, [0.62, 0, -0.2], [1.15, 0, -0.38]), 'armR');
  named(arm(-1, [1.05, 0, 0.5], [0.62, 0, 0.5]), 'armL');
  named(joint(arms, 0.12, -0.12, -0.3), 'gunMount');

  const leg = (side, suffix) => {
    const hip = named(joint(hips, side * 0.11, -0.05, 0), 'hip' + suffix);
    add(hip, capsule(0.085, 0.27), u.cloth, [0, -0.2, 0], null, [1, 1, 1.05]);
    add(hip, rbox(0.06, 0.15, 0.12, 0.025), u.cloth, [side * 0.075, -0.25, 0]);
    add(hip, ring(0.083, 0.012), u.strap, [0, -0.15, 0], [1.5708, 0, 0]);
    if (side > 0) {
      add(hip, rbox(0.055, 0.17, 0.09, 0.02), u.strap, [0.105, -0.17, -0.01]);
      add(hip, rbox(0.035, 0.07, 0.055, 0.012), '#1c1f24', [0.108, -0.07, -0.02], null, null, 'gloss');
    }
    const knee = named(joint(hip, 0, -0.43, 0), 'knee' + suffix);
    add(knee, capsule(0.067, 0.27), u.cloth, [0, -0.17, 0]);
    add(knee, rbox(0.115, 0.13, 0.06, 0.03), u.vest, [0, -0.015, -0.072]);
    add(knee, tube(0.072, 0.078, 0.09), BOOT, [0, -0.33, 0]);
    add(knee, rbox(0.135, 0.1, 0.25, 0.045), BOOT, [0, -0.4, -0.045]);
    add(knee, rbox(0.15, 0.035, 0.28, 0.012), '#141312', [0, -0.445, -0.048]);
  };
  leg(-1, 'L');
  leg(1, 'R');
  return mergeByMaterial(root);
}

export class SoldierModel {
  constructor(team) {
    templates[team] ||= assemble(team);
    this.root = templates[team].clone(true);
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

  setWeapon(id, attach = {}) {
    const key = id + Object.values(attach).join();
    if (this.weaponKey === key) return;
    this.weaponKey = key;
    if (this.gun) this.gunMount.remove(this.gun);
    if (!this.guns.has(key)) {
      const g = buildGun(id, attach);
      g.traverse((o) => (o.castShadow = true));
      this.guns.set(key, g);
    }
    this.gun = this.guns.get(key);
    this.gunMount.add(this.gun);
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
  }
}

// A falling body left behind when a soldier dies.
export class Corpse {
  constructor(model, away) {
    this.group = model.root.clone(true);
    this.t = 0;
    // Topple away from the shot, around the feet.
    const local = away ? wrapAngle(Math.atan2(-away.x, -away.z) - this.group.rotation.y) : Math.PI;
    this.axis = new THREE.Vector3(-Math.cos(local), 0, Math.sin(local)).normalize();
    this.body = this.group.children[0];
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
    // The weapon is left as a pickup, not clutched by the body.
    this.group.getObjectByName('gunMount').visible = false;
  }

  update(dt) {
    this.t += dt;
    const k = Math.min(1, this.t / 0.6);
    const e = k * k * (3 - 2 * k);
    // A small bounce as the body lands.
    const bounce = this.t > 0.6 && this.t < 0.85 ? Math.sin(((this.t - 0.6) / 0.25) * Math.PI) * 0.05 : 0;
    this.body.quaternion.setFromAxisAngle(this.axis, e * 1.52 - bounce);
    this.body.position.y = e * 0.14 + bounce * 0.3;
    this.hips.position.y = lerp(this.hipsY, 0.9, e);
    const limp = Math.min(1, this.t / 0.45);
    for (const j of this.joints) j.node.quaternion.slerpQuaternions(j.from, j.to, limp);
    if (this.t > 5) this.group.position.y -= dt * 0.25;
    return this.t < 7;
  }
}
