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
    // side: +1 for the right hand, -1 for the left.
    const limb = (hand, elbow, side) => {
      const g = new THREE.Group();
      const from = new THREE.Vector3(...hand);
      const to = new THREE.Vector3(...elbow);
      const dir = to.clone().sub(from);
      const len = dir.length();
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.046, len, 10), sleeve);
      fore.position.copy(from).addScaledVector(dir, 0.5);
      fore.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      g.add(fore);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.039, 0.03, 10), band);
      cuff.position.copy(from).addScaledVector(dir, 0.16);
      cuff.quaternion.copy(fore.quaternion);
      g.add(cuff);
      const piece = (w, h, d, x, y, z, rz = 0) => {
        const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.4), glove);
        m.position.copy(from).add(new THREE.Vector3(x, y, z));
        m.rotation.z = rz;
        g.add(m);
      };
      piece(0.056, 0.06, 0.092, side * 0.012, -0.004, 0.004);
      // Four fingers curling under the weapon, and the thumb over the top.
      for (let i = 0; i < 4; i++) {
        const z = -0.034 + i * 0.022;
        piece(0.046, 0.019, 0.019, -side * 0.012, -0.034, z, side * 0.18);
        piece(0.018, 0.034, 0.018, -side * 0.036, -0.018, z, -side * 0.15);
      }
      piece(0.022, 0.022, 0.062, -side * 0.026, 0.026, -0.02, side * 0.3);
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
