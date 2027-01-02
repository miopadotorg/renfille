// The first-person hands and weapon, drawn in their own pass so they never clip
// into walls.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildGun, grenadeModel } from './guns.js';
import { flashSprite, fabricNormal } from './textures.js';
import { mergeByMaterial } from './merge.js';
import { damp, clamp, lerp } from '../core/math.js';
import { MELEE } from '../sim/weapons.js';

const smooth = (t) => t * t * (3 - 2 * t);

export class Viewmodel {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.02, 10);
    this.hemi = new THREE.HemisphereLight('#dfe8ff', '#6a5a4c', 2.4);
    const fill = new THREE.DirectionalLight('#cfe0ff', 1.1);
    fill.position.set(-1, 0.4, 0.8);
    this.scene.add(fill);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff', 1.8);
    this.sun.position.set(0.5, 1, 0.6);
    this.scene.add(this.sun);
    this.flashLight = new THREE.PointLight('#ffb050', 0, 4, 2);
    this.scene.add(this.flashLight);

    this.rig = new THREE.Group();
    this.scene.add(this.rig);
    this.guns = new Map();
    this.gunKey = null;
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashSprite(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.visible = false;
    this.rig.add(this.flash);

    this.frag = grenadeModel('frag');
    this.frag.visible = false;
    this.scene.add(this.frag);

    this.sway = { x: 0, y: 0 };
    this.bob = 0;
    this.bobAmp = 0;
    this.kick = 0;
    this.kickRot = 0;
    this.sprint = 0;
    this.land = 0;
    // How far the gun trails a sidestep, a jump and the last fall.
    this.lean = 0;
    this.lift = 0;
    this.fall = 0;
    // 1 while the gun is still coming up after appearing somewhere new.
    this.raise = 1;
    this.at = new THREE.Vector3();
    this.flashT = 0;
  }

  setTheme(theme) {
    this.hemi.color.set(theme.ambient.sky);
    this.hemi.groundColor.set(theme.ambient.ground);
    this.sun.color.set(theme.sun.color);
  }

  makeArms(gun) {
    const glove = new THREE.MeshStandardMaterial({ color: '#2a2f36', roughness: 0.68, normalMap: fabricNormal() });
    const sleeve = new THREE.MeshStandardMaterial({ color: '#3f5168', roughness: 0.9, normalMap: fabricNormal() });
    const band = new THREE.MeshStandardMaterial({ color: '#39c6ff', emissive: '#39c6ff', emissiveIntensity: 0.4 });
    const pad = new THREE.MeshStandardMaterial({ color: '#181c21', roughness: 0.5, metalness: 0.25 });
    const Y = new THREE.Vector3(0, 1, 0);
    // side: +1 for the right hand, -1 for the left.
    const limb = (hand, elbow, side) => {
      const g = new THREE.Group();
      const from = new THREE.Vector3(...hand);
      const to = new THREE.Vector3(...elbow);
      const dir = to.clone().sub(from);
      const len = dir.length();
      const along = dir.clone().normalize();
      const add = (geo, material, position) => {
        const m = new THREE.Mesh(geo, material);
        m.position.copy(position);
        g.add(m);
        return m;
      };
      // The sleeve widens towards the elbow and bunches into folds.
      const profile = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const fold = Math.sin(t * 46) * 0.0022 * Math.sin(t * Math.PI) + Math.sin(t * 19 + side) * 0.0018;
        profile.push(new THREE.Vector2(0.029 + t * 0.019 + fold, t * len));
      }
      const sleeveMesh = add(new THREE.LatheGeometry(profile, 36), sleeve, from);
      sleeveMesh.quaternion.setFromUnitVectors(Y, along);
      // Cuff strap, team band and a wrist watch or buckle.
      for (const [at, r, h, material] of [[0.012, 0.0345, 0.026, glove], [0.15, 0.0385, 0.022, band], [0.06, 0.0345, 0.012, pad]]) {
        const ring = add(new THREE.CylinderGeometry(r, r + 0.001, h, 36), material, from.clone().addScaledVector(dir, at));
        ring.quaternion.copy(sleeveMesh.quaternion);
      }
      const at = (x, y, z) => from.clone().add(new THREE.Vector3(x, y, z));
      const block = (w, h, d, x, y, z, rz = 0, material = glove) => {
        const m = add(new RoundedBoxGeometry(w, h, d, 4, Math.min(w, h, d) * 0.45), material, at(x, y, z));
        m.rotation.z = rz;
      };
      // One bone of a finger, from point to point.
      const bone = (a, b, r, material = glove) => {
        const p = at(...a);
        const q = at(...b);
        const m = add(new THREE.CapsuleGeometry(r, p.distanceTo(q), 6, 14), material, p.clone().lerp(q, 0.5));
        m.quaternion.setFromUnitVectors(Y, q.sub(p).normalize());
      };
      block(0.05, 0.058, 0.086, side * 0.014, -0.004, 0.004);
      block(0.014, 0.03, 0.074, side * 0.04, 0.004, 0.0, 0, pad);
      // Four fingers curling under the weapon, each in three joints.
      for (let i = 0; i < 4; i++) {
        const z = -0.033 + i * 0.022;
        const r = i === 3 ? 0.0086 : 0.0096;
        const knuckle = [side * 0.022, -0.024, z];
        const middle = [-side * 0.008, -0.04, z - 0.002];
        const tip = [-side * 0.034, -0.03, z - 0.003];
        const end = [-side * 0.039, -0.008, z - 0.003];
        bone(knuckle, middle, r);
        bone(middle, tip, r * 0.94);
        bone(tip, end, r * 0.88);
        add(new THREE.SphereGeometry(r * 1.06, 14, 10), pad, at(side * 0.027, -0.019, z));
      }
      bone([side * 0.012, 0.012, 0.022], [-side * 0.012, 0.032, -0.004], 0.0115);
      bone([-side * 0.012, 0.032, -0.004], [-side * 0.032, 0.028, -0.036], 0.0102);
      return g;
    };
    const u = gun.userData;
    const right = limb([0.005, -0.055, 0.025], [0.17, -0.34, 0.36], 1);
    gun.add(mergeByMaterial(right));
    const left = u.fore === null
      ? limb([-0.028, -0.075, 0.035], [-0.24, -0.4, 0.28], -1)
      : limb([-0.02, -0.022, u.fore], [-0.28, -0.32, u.fore + 0.36], -1);
    if (u.id === 'knife') left.visible = false;
    gun.add(mergeByMaterial(left));
    u.leftArm = left;
  }

  gun(id, attach = {}) {
    const key = id + Object.values(attach).join();
    if (!this.guns.has(key)) {
      const g = buildGun(id, attach);
      this.makeArms(g);
      g.visible = false;
      this.rig.add(g);
      this.guns.set(key, g);
    }
    return this.guns.get(key);
  }

  fired(def) {
    const heavy = def.kickUp / 0.0108;
    this.kick = Math.min(1.6, this.kick + 0.55 + heavy * 0.25);
    this.kickRot = Math.min(1.5, this.kickRot + 0.4 + heavy * 0.3);
    this.flashT = 0.045;
    this.flash.material.rotation = Math.random() * Math.PI * 2;
    this.flashScale = 0.13 + Math.min(0.16, heavy * 0.05) + Math.random() * 0.05;
  }

  update(s, dt, { lookDx = 0, lookDy = 0 } = {}) {
    const def = s.weapon.def;
    const melee = s.meleeT > 0;
    const id = melee ? 'knife' : def.id;
    const attach = melee ? {} : def.attach;
    const key = id + Object.values(attach || {}).join();
    if (this.gunKey !== key) {
      if (this.current) this.current.visible = false;
      this.gunKey = key;
      this.current = this.gun(id, attach);
    }
    const gun = this.current;
    const u = gun.userData;
    const ads = melee ? 0 : smooth(s.adsT);
    const speed = Math.hypot(s.vel.x, s.vel.z);

    this.sway.x = damp(this.sway.x, clamp(-lookDx * 0.0009, -0.045, 0.045), 9, dt);
    this.sway.y = damp(this.sway.y, clamp(lookDy * 0.0009, -0.045, 0.045), 9, dt);
    this.bobAmp = damp(this.bobAmp, s.onGround && s.sliding <= 0 ? Math.min(1, speed / 5) : 0, 8, dt);
    this.bob += dt * (3 + speed * 1.45);
    this.kick = damp(this.kick, 0, 14, dt);
    this.kickRot = damp(this.kickRot, 0, 11, dt);
    this.sprint = damp(this.sprint, s.sprinting ? 1 : 0, 10, dt);
    this.land = damp(this.land, 0, 7, dt);

    // A jump in position means a fresh spawn: bring the gun up again.
    if (Math.hypot(s.pos.x - this.at.x, s.pos.z - this.at.z) > 3) {
      this.raise = 1;
      this.fall = 0;
    }
    this.at.copy(s.pos);
    this.raise = damp(this.raise, 0, 7, dt);

    // Speed to the wearer's right.
    const side = s.vel.x * Math.cos(s.yaw) - s.vel.z * Math.sin(s.yaw);
    this.lean = damp(this.lean, clamp(side / 6, -1, 1), 8, dt);
    this.lift = damp(this.lift, s.onGround ? 0 : clamp(s.vel.y, -8, 6), 10, dt);
    if (!s.onGround) this.fall = Math.min(this.fall, s.vel.y);
    // (The gun is put away while dropping in, see main.js.)
    else {
      if (this.fall < -3.5) this.land = Math.min(1.3, -this.fall / 8);
      this.fall = 0;
    }

    const steady = 1 - ads * 0.88;
    const bobX = Math.sin(this.bob) * 0.016 * this.bobAmp * steady;
    const bobY = -Math.abs(Math.cos(this.bob)) * 0.016 * this.bobAmp * steady;
    const breathe = Math.sin(performance.now() * 0.0016) * 0.0025 * steady;

    const pistol = def.slot === 'secondary';
    const hip = { x: pistol ? 0.13 : 0.17, y: pistol ? -0.17 : -0.2, z: pistol ? -0.46 : -0.44 };
    const aim = { x: 0, y: -u.sight, z: -0.44 };
    let x = lerp(hip.x, aim.x, ads) + bobX + this.sway.x * steady;
    let y = lerp(hip.y, aim.y, ads) + bobY + this.sway.y * steady + breathe - this.land * 0.05 * steady;
    let z = lerp(hip.z, aim.z, ads) + this.kick * 0.035 * (1 - ads * 0.55);
    let rx = this.kickRot * 0.075 * (1 - ads * 0.8) + this.sway.y * 0.8 * steady;
    let ry = this.sway.x * 1.2 * steady;
    let rz = -this.sway.x * 1.4 * steady - (s.sliding > 0 ? 0.28 * steady : 0);

    // Weight: trail a sidestep, hang back on the way up and float on the way down.
    x -= this.lean * 0.012 * steady;
    rz -= this.lean * 0.075 * steady;
    y -= this.lift * 0.0045 * steady;
    rx += (this.lift * 0.012 - this.land * 0.09) * steady;
    y -= this.raise * 0.26;
    rx -= this.raise * 0.9;

    // Sprint pose.
    x -= this.sprint * 0.05;
    y -= this.sprint * 0.03;
    rx -= this.sprint * 0.25;
    ry += this.sprint * 0.7;
    rz += this.sprint * 0.2;

    // Draw the new weapon up from below.
    if (s.swapping > 0) {
      const k = clamp(s.swapping / def.swap, 0, 1);
      y -= k * 0.25;
      rx -= k * 0.8;
    }

    // Reload: tilt, drop the magazine, slap a new one in.
    const mag = u.mag;
    if (mag && !mag.userData.home) mag.userData.home = mag.position.clone();
    if (mag) {
      mag.position.copy(mag.userData.home);
      mag.visible = true;
    }
    if (u.leftArm) u.leftArm.position.set(0, 0, 0);
    if (s.reloading > 0 && !melee) {
      const total = def.reload * (s.armor > 0 ? 0.75 : 1) + (def.shellReload ? 0.15 : 0);
      const p = clamp(1 - s.reloading / total, 0, 1);
      const tilt = def.shellReload ? 1 : Math.sin(Math.min(1, p / 0.18) * Math.PI * 0.5) * (p > 0.82 ? smooth((1 - p) / 0.18) : 1);
      rz += tilt * 0.55;
      rx += tilt * 0.18;
      y -= tilt * 0.035;
      x -= tilt * 0.035;
      if (def.shellReload) {
        const push = Math.sin(p * Math.PI);
        u.leftArm?.position.set(0.01, -push * 0.08, push * 0.17);
      } else if (mag) {
        const out = p < 0.2 ? 0 : p < 0.4 ? (p - 0.2) / 0.2 : p < 0.55 ? 1 : p < 0.75 ? 1 - (p - 0.55) / 0.2 : 0;
        mag.position.y -= out * 0.22;
        mag.visible = !(p > 0.4 && p < 0.55);
        u.leftArm?.position.set(0, -out * 0.2, out * 0.16);
        const slap = p > 0.74 && p < 0.82 ? Math.sin(((p - 0.74) / 0.08) * Math.PI) : 0;
        y += slap * 0.018;
      }
    }

    // Working the action between shots.
    const cycle = def.rpm < 120 ? clamp(s.cooldown / (60 / def.rpm), 0, 1) : 0;
    const pull = cycle > 0.15 && cycle < 0.75 ? Math.sin(((cycle - 0.15) / 0.6) * Math.PI) : 0;
    if (u.pump) u.pump.position.z = pull * 0.08;
    if (u.bolt) u.bolt.position.z = pull * 0.07;
    if (u.slide) u.slide.position.z = s.weapon.mag === 0 ? 0.035 : Math.min(0.04, this.kick * 0.04);
    rz += pull * 0.12 * (1 - ads);

    if (melee) {
      const k = 1 - s.meleeT / MELEE.cooldown;
      const stab = k < 0.25 ? smooth(k / 0.25) : 1 - smooth((k - 0.25) / 0.75);
      x = 0.14 - stab * 0.16;
      y = -0.16 + stab * 0.04;
      z = -0.3 - stab * 0.22;
      rx = 0.1;
      ry = 0.5 - stab * 0.55;
      rz = -0.9 + stab * 0.6;
    }

    // Grenade in hand: lower the gun.
    const throwing = s.throwing > 0;
    this.frag.visible = throwing;
    if (throwing) {
      const k = Math.min(1, s.throwing / 0.2);
      y -= 0.18 * k;
      rx -= 0.5 * k;
      this.frag.position.set(-0.14, -0.08 - (1 - k) * 0.2, -0.34);
      this.frag.rotation.z = s.throwing * 0.6;
    }

    gun.position.set(x, y, z);
    gun.rotation.set(rx, ry, rz);

    // Hide the model behind a scope overlay.
    this.scoped = def.sight.startsWith('scope') && ads > 0.88 && !melee;
    this.scopeZoom = def.sight;
    gun.visible = !this.scoped;

    this.flashT -= dt;
    const showFlash = this.flashT > 0 && !this.scoped && !melee;
    this.flash.visible = showFlash && !def.quiet;
    this.flashLight.intensity = showFlash && !def.quiet ? 2.2 : 0;
    if (showFlash) {
      gun.updateMatrix();
      this.flash.position.set(0, id === 'mauler' ? 0.06 : 0.045, u.muzzle - 0.04).applyMatrix4(gun.matrix);
      this.flash.scale.setScalar(this.flashScale * (1 - ads * 0.5));
      this.flashLight.position.copy(this.flash.position);
    }
  }

  // Muzzle position in camera space, for tracers.
  muzzle(out) {
    const g = this.current;
    if (!g) return out.set(0.15, -0.14, -0.9);
    g.updateMatrix();
    return out.set(0, 0.045, g.userData.muzzle).applyMatrix4(g.matrix);
  }
}
