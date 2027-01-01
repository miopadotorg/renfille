// Articulated soldier models with procedural animation.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildGun } from './guns.js';
import { mergeByMaterial } from './merge.js';
import { damp, clamp, wrapAngle } from '../core/math.js';

export const TEAM_COLORS = ['#39c6ff', '#ff5a36'];
const UNIFORM = [
  { cloth: '#3f5168', vest: '#27364a', skin: '#c89070', helmet: '#31465c' },
  { cloth: '#7a6347', vest: '#453526', skin: '#b87c58', helmet: '#5c4630' },
];

const geoCache = new Map();
function rbox(w, h, d, r = 0.035) {
  const key = `${w},${h},${d}`;
  if (!geoCache.has(key)) geoCache.set(key, new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.2, h / 2.2, d / 2.2)));
  return geoCache.get(key);
}

function add(parent, geo, mat, x, y, z) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}
const joint = (parent, x, y, z) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

const templates = [null, null];
const JOINTS = ['body', 'hips', 'spine', 'neck', 'arms', 'armL', 'armR', 'gunMount', 'hipL', 'kneeL', 'hipR', 'kneeR'];

function assemble(team) {
  const u = UNIFORM[team];
  const std = (color, roughness = 0.85, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const cloth = std(u.cloth);
  const vest = std(u.vest, 0.7);
  const skin = std(u.skin, 0.65);
  const helmet = std(u.helmet, 0.5, { metalness: 0.25 });
  const boot = std('#23211f', 0.7);
  const accent = std(TEAM_COLORS[team], 0.4, { emissive: TEAM_COLORS[team], emissiveIntensity: 0.55 });

  const named = (node, name) => {
    node.name = name;
    return node;
  };
  const root = new THREE.Group();
  const body = named(joint(root, 0, 0, 0), 'body');
  const hips = named(joint(body, 0, 0.93, 0), 'hips');
  add(hips, rbox(0.38, 0.2, 0.24), vest, 0, 0, 0);

  const spine = named(joint(hips, 0, 0.08, 0), 'spine');
  add(spine, rbox(0.44, 0.5, 0.25, 0.08), cloth, 0, 0.27, 0);
  add(spine, rbox(0.47, 0.34, 0.3, 0.05), vest, 0, 0.27, 0);
  for (const x of [-0.13, 0, 0.13]) add(spine, rbox(0.1, 0.13, 0.07), vest, x, 0.15, -0.17);
  add(spine, rbox(0.3, 0.3, 0.12), helmet, 0, 0.3, 0.2);
  add(spine, rbox(0.14, 0.035, 0.02, 0.005), accent, 0, 0.4, -0.157);

  const neck = named(joint(spine, 0, 0.54, 0), 'neck');
  add(neck, rbox(0.22, 0.24, 0.23, 0.08), skin, 0, 0.13, 0);
  add(neck, rbox(0.29, 0.15, 0.3, 0.075), helmet, 0, 0.24, 0.005);
  add(neck, rbox(0.31, 0.03, 0.32, 0.012), helmet, 0, 0.175, 0.005);
  add(neck, rbox(0.21, 0.05, 0.03, 0.012), accent, 0, 0.14, -0.118);
  add(neck, rbox(0.23, 0.08, 0.1, 0.03), vest, 0, 0.04, -0.08);

  // Arms reach forward to hold the weapon; the whole assembly pitches with aim.
  const arms = named(joint(spine, 0, 0.42, 0), 'arms');
  const arm = (side, upperRot, foreRot) => {
    const shoulder = joint(arms, side * 0.27, 0, 0);
    shoulder.rotation.set(...upperRot);
    add(shoulder, rbox(0.13, 0.31, 0.13, 0.05), cloth, 0, -0.13, 0);
    add(shoulder, rbox(0.145, 0.07, 0.145, 0.02), accent, 0, -0.08, 0);
    const e = joint(shoulder, 0, -0.28, 0);
    e.rotation.set(...foreRot);
    add(e, rbox(0.11, 0.3, 0.11, 0.045), cloth, 0, -0.13, 0);
    add(e, rbox(0.09, 0.1, 0.09, 0.035), boot, 0, -0.3, 0);
    return shoulder;
  };
  named(arm(1, [0.62, 0, -0.2], [1.15, 0, -0.38]), 'armR');
  named(arm(-1, [1.05, 0, 0.5], [0.62, 0, 0.5]), 'armL');
  named(joint(arms, 0.12, -0.12, -0.3), 'gunMount');

  const leg = (side, suffix) => {
    const hip = named(joint(hips, side * 0.12, -0.05, 0), 'hip' + suffix);
    add(hip, rbox(0.17, 0.46, 0.18, 0.06), cloth, 0, -0.2, 0);
    const knee = named(joint(hip, 0, -0.43, 0), 'knee' + suffix);
    add(knee, rbox(0.145, 0.42, 0.155, 0.05), cloth, 0, -0.19, 0);
    add(knee, rbox(0.12, 0.1, 0.06, 0.025), vest, 0, -0.01, -0.09);
    add(knee, rbox(0.165, 0.11, 0.27, 0.045), boot, 0, -0.4, -0.045);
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
    const amp = this.moveAmp * (s.sprinting ? 1.05 : 0.65);
    const swing = Math.sin(this.phase * 2.1);
    const air = s.onGround ? 0 : 1;

    this.hips.position.y = 0.93 - c * 0.38 - Math.abs(Math.cos(this.phase * 2.1)) * 0.045 * this.moveAmp;
    const pitch = clamp(s.pitch, -1.2, 1.2);
    this.spine.rotation.set(-c * 0.28 - (s.sprinting ? 0.22 : 0) + pitch * 0.35 + this.flinch * 0.2, -side * 0.15 * this.moveAmp, 0);
    this.neck.rotation.x = pitch * 0.4 + c * 0.24;
    this.arms.rotation.x = pitch * 0.65 + c * 0.2 - (s.sprinting ? 0.5 : 0) + this.recoil * 0.12 - (s.reloading > 0 ? 0.45 : 0);
    this.arms.rotation.y = s.sprinting ? 0.55 : 0;
    this.arms.position.z = this.recoil * 0.04;

    const legs = [
      [this.legL, swing, 1],
      [this.legR, -swing, -1],
    ];
    for (const [leg, w, dir] of legs) {
      leg.hip.rotation.x = w * amp * Math.max(0.25, Math.abs(forward)) + c * (dir > 0 ? 1.35 : 0.5) + air * (dir > 0 ? 0.7 : 0.2);
      leg.hip.rotation.z = w * amp * side * 0.35;
      leg.knee.rotation.x = -Math.max(0, Math.cos(this.phase * 2.1) * dir) * amp * 1.5 - c * (dir > 0 ? 1.75 : 1.6) - air * 0.8 - 0.06;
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
  }

  update(dt) {
    this.t += dt;
    const k = Math.min(1, this.t / 0.55);
    const e = k * k * (3 - 2 * k);
    this.body.quaternion.setFromAxisAngle(this.axis, e * 1.5);
    this.body.position.y = e * 0.14;
    if (this.t > 5) this.group.position.y -= dt * 0.25;
    return this.t < 7;
  }
}
