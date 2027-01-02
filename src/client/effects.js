// Impact debris, tracers, decals, smoke, explosions, grenades and flags.
import * as THREE from 'three';
import { softSprite, flashSprite, holeSprite } from './textures.js';
import { grenadeModel, buildGun } from './guns.js';
import { shade } from './lite.js';
import { GpuFx } from './gpufx.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

let textures = null;
const MAX_DECALS = 220;
const MAX_RINGS = 64;

// A gun lying on the ground is drawn in one piece, its parts' colours painted on.
const lying = new Map();
let lyingMaterial = null;
function droppedGun(id, attach) {
  const key = id + Object.values(attach || {}).join();
  if (!lying.has(key)) {
    const gun = buildGun(id, attach, true);
    gun.updateMatrixWorld(true);
    const parts = [];
    gun.traverse((o) => {
      // Sight glass is left out.
      if (!o.isMesh || o.material.transparent) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const extra of Object.keys(g.attributes)) if (extra !== 'position' && extra !== 'normal') g.deleteAttribute(extra);
      g.applyMatrix4(o.matrixWorld);
      const colour = o.material.color;
      const data = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < data.length; i += 3) data.set([colour.r, colour.g, colour.b], i);
      g.setAttribute('color', new THREE.BufferAttribute(data, 3));
      parts.push(g);
    });
    lying.set(key, mergeGeometries(parts, false));
  }
  lyingMaterial ||= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.5, roughness: 0.55 });
  return new THREE.Mesh(lying.get(key), lyingMaterial);
}
const rand = (a, b) => a + Math.random() * (b - a);

export class Effects {
  constructor(scene, theme, map) {
    this.scene = scene;
    this.theme = theme;
    this.ground = map.terrain ? (x, z) => map.terrain.heightAt(x, z) : () => 0;
    this.root = new THREE.Group();
    scene.add(this.root);

    textures ||= {
      hole: holeSprite(),
      puff: softSprite('rgba(255,255,255,0.95)', 'rgba(255,255,255,0)', true),
      glow: softSprite('rgba(255,240,200,1)', 'rgba(255,120,30,0)'),
      flash: flashSprite(),
    };
    this.decals = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.13, 0.13),
      new THREE.MeshBasicMaterial({ map: textures.hole, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
      MAX_DECALS,
    );
    this.decals.count = 0;
    this.decals.frustumCulled = false;
    this.decalNext = 0;
    this.root.add(this.decals);

    this.gpu = new GpuFx(this.root, textures);
    this.puffTex = textures.puff;
    this.glowTex = textures.glow;
    this.flashTex = textures.flash;
    this.smokes = new Map();
    this.grenades = new Map();
    this.markers = new Map();
    this.barrageRings = [];
    this.drops = new Map();
    // The marker rings under dropped guns, all in one draw.
    this.rings = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.42, 0.48, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      MAX_RINGS,
    );
    this.rings.count = 0;
    this.rings.frustumCulled = false;
    this.root.add(this.rings);

    this.lights = [0, 1, 2].map(() => {
      const l = new THREE.PointLight('#ffb060', 0, 14, 1.8);
      this.root.add(l);
      return { light: l, t: 0, dur: 0.1, power: 0 };
    });
    this.lightNext = 0;

    this.dummy = new THREE.Object3D();
    this.color = new THREE.Color();
    // The graphics card particles, set by the game.
    this.sim = null;
  }

  particle(x, y, z, vx, vy, vz, color, size, life, gravity = 12) {
    this.gpu.chip(x, y, z, vx, vy, vz, color, size, life, gravity, this.ground(x + vx * 0.25, z + vz * 0.25) + 0.012, rand(0, 6));
  }

  light(at, color, power, dur) {
    const slot = this.lights[this.lightNext++ % this.lights.length];
    slot.light.position.set(at.x, at.y, at.z);
    slot.light.color.set(color);
    slot.power = power;
    slot.t = slot.dur = dur;
  }

  sprite(tex, at, options) {
    this.gpu.sprite(tex, at, { ...options, turn: rand(0, 6.28) });
  }

  tracer(from, to, color = '#ffd27a', width = 0.018) {
    const dir = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len < 1.5) return;
    dir.x /= len;
    dir.y /= len;
    dir.z /= len;
    this.gpu.tracer(from, dir, len, color, width);
  }

  impact(at, normal, mat) {
    const n = normal || { x: 0, y: 1, z: 0 };
    const wood = mat === 'wood' || mat === 'plaster' || mat === 'plasterWarm';
    const metal = mat && (mat.startsWith('container') || ['metal', 'metalwall', 'rust', 'barrel', 'tank', 'hazard', 'crateMetal', 'hut'].includes(mat));
    const dust = !mat ? this.theme.dust : wood ? '#b99a6a' : '#a7a29a';
    for (let i = 0; i < 5; i++) {
      this.particle(at.x, at.y, at.z, n.x * rand(1, 3) + rand(-1, 1), n.y * rand(1, 3) + rand(-0.5, 1.5), n.z * rand(1, 3) + rand(-1, 1), dust, rand(0.015, 0.04), rand(0.25, 0.6));
    }
    if (metal) {
      for (let i = 0; i < 5; i++) {
        this.particle(at.x, at.y, at.z, n.x * 4 + rand(-3, 3), n.y * 4 + rand(-1, 3), n.z * 4 + rand(-3, 3), '#ffd36b', 0.018, rand(0.08, 0.22));
      }
      this.sprite(this.glowTex, at, { size: 0.18, life: 0.06, additive: true });
      this.sim?.burst('spark', at, n, 260, 7);
    }
    this.sim?.burst('chip', at, n, metal ? 60 : 180, 3.2);
    this.sprite(this.puffTex, { x: at.x + n.x * 0.05, y: at.y + n.y * 0.05, z: at.z + n.z * 0.05 }, { size: 0.12, grow: 1.1, life: 0.45, color: dust, opacity: 0.55 });
    this.decal(at, n);
  }

  decal(at, n) {
    const d = this.dummy;
    d.position.set(at.x + n.x * 0.006, at.y + n.y * 0.006, at.z + n.z * 0.006);
    d.lookAt(d.position.x + n.x, d.position.y + n.y, d.position.z + n.z);
    d.rotateZ(rand(0, 6.28));
    d.scale.setScalar(rand(0.75, 1.2));
    d.updateMatrix();
    this.decals.setMatrixAt(this.decalNext, d.matrix);
    this.decalNext = (this.decalNext + 1) % MAX_DECALS;
    this.decals.count = Math.min(MAX_DECALS, this.decals.count + 1);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  blood(at, from) {
    let dx = 0;
    let dz = 0;
    if (from) {
      const l = Math.hypot(at.x - from.x, at.z - from.z) || 1;
      dx = (at.x - from.x) / l;
      dz = (at.z - from.z) / l;
    }
    for (let i = 0; i < 9; i++) {
      this.particle(at.x, at.y, at.z, dx * rand(0.5, 3) + rand(-1, 1), rand(-0.5, 2), dz * rand(0.5, 3) + rand(-1, 1), i % 2 ? '#8c1414' : '#b02424', rand(0.02, 0.045), rand(0.25, 0.55));
    }
    this.sprite(this.puffTex, at, { size: 0.15, grow: 1.4, life: 0.25, color: '#9a1c1c', opacity: 0.7 });
  }

  casing(at, right) {
    this.particle(at.x, at.y, at.z, right.x * rand(1.5, 2.6), rand(0.8, 1.8), right.z * rand(1.5, 2.6), '#c9a14a', 0.022, 0.9, 14);
  }

  explosion(at, radius) {
    this.light(at, '#ff9a40', 60, 0.35);
    this.sim?.burst('spark', at, null, 2000, 15);
    this.sim?.burst('chip', at, null, 2000, 11);
    this.sprite(this.flashTex, { x: at.x, y: at.y + 0.5, z: at.z }, { size: radius * 0.4, grow: radius * 2.8, life: 0.12, additive: true });
    for (let i = 0; i < 9; i++) {
      this.sprite(this.glowTex, { x: at.x + rand(-1, 1), y: at.y + rand(0, 1.2), z: at.z + rand(-1, 1) }, {
        size: rand(0.6, 1.6), grow: rand(2, 5), life: rand(0.18, 0.42), additive: true, color: i % 2 ? '#ffb347' : '#ff6a2a',
      });
    }
    for (let i = 0; i < 12; i++) {
      this.sprite(this.puffTex, { x: at.x + rand(-1.2, 1.2), y: at.y + rand(0.1, 1.5), z: at.z + rand(-1.2, 1.2) }, {
        size: rand(0.8, 1.6), grow: rand(0.8, 2), life: rand(1, 2.4), color: i % 3 ? '#3a3531' : '#6b6055', opacity: 0.75,
        vel: { x: rand(-0.7, 0.7), y: rand(0.3, 1.4), z: rand(-0.7, 0.7) }, fadeIn: 0.08,
      });
    }
    for (let i = 0; i < 60; i++) {
      const a = rand(0, 6.28);
      const v = rand(2, 11);
      this.particle(at.x, at.y + 0.1, at.z, Math.cos(a) * v, rand(1, 9), Math.sin(a) * v, i % 3 ? '#2d2824' : '#ffb03a', rand(0.03, 0.09), rand(0.5, 1.4));
    }
    this.decal({ x: at.x, y: Math.max(this.ground(at.x, at.z) + 0.01, at.y - 0.14), z: at.z }, { x: 0, y: 1, z: 0 });
  }

  flashbang(at) {
    this.light(at, '#ffffff', 140, 0.25);
    this.sprite(this.glowTex, at, { size: 2, grow: 20, life: 0.18, additive: true, color: '#ffffff' });
  }

  syncSmokes(list, dt) {
    const alive = new Set();
    this.gpu.clouds.clear();
    for (const s of list) {
      alive.add(s.id);
      let cloud = this.smokes.get(s.id);
      if (!cloud) {
        cloud = [];
        for (let i = 0; i < 34; i++) {
          const off = new THREE.Vector3(rand(-1, 1), rand(-0.5, 0.75), rand(-1, 1));
          if (off.length() > 1) off.normalize();
          cloud.push({ off, turn: 0, spin: rand(-0.25, 0.25), size: rand(2, 3.2), color: i % 2 ? '#aeb4b4' : '#8f9697' });
        }
        this.smokes.set(s.id, cloud);
      }
      const grow = Math.min(1, s.t / 1.2);
      const fade = Math.min(1, Math.max(0, (s.duration - s.t) / 2.5));
      for (const p of cloud) {
        p.turn += p.spin * dt;
        this.gpu.puff(
          s.x + p.off.x * s.radius * 0.72 * grow, Math.max(0.4, s.y + p.off.y * s.radius * 0.55 * grow), s.z + p.off.z * s.radius * 0.72 * grow,
          p.size * (0.3 + grow * 0.7), 0.92 * fade * grow, p.color, p.turn,
        );
      }
    }
    for (const id of this.smokes.keys()) if (!alive.has(id)) this.smokes.delete(id);
  }

  syncGrenades(list, dt) {
    const alive = new Set();
    for (const g of list) {
      alive.add(g.id);
      let m = this.grenades.get(g.id);
      if (!m) {
        m = grenadeModel(g.kind);
        this.root.add(m);
        this.grenades.set(g.id, m);
      }
      m.position.set(g.x, g.y, g.z);
      const speed = Math.hypot(g.vx, g.vz);
      m.rotation.x += speed * dt * 2;
      m.rotation.z += speed * dt;
    }
    for (const [id, m] of this.grenades) {
      if (alive.has(id)) continue;
      this.root.remove(m);
      this.grenades.delete(id);
    }
  }

  // Objective rings with a floating letter.
  syncZones(zones, playerTeam, time) {
    const key = zones.map((z) => `${z.name}${z.x},${z.z}`).join('|');
    if (key !== this.zoneKey) {
      this.zoneKey = key;
      for (const m of this.markers.values()) this.root.remove(m.group);
      this.markers.clear();
      for (const z of zones) {
        const group = new THREE.Group();
        group.position.set(z.x, z.y, z.z);
        const mat = new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
        const ring = new THREE.Mesh(new THREE.RingGeometry(z.r - 0.14, z.r, 48), mat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.03;
        const wallMat = new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide });
        const wall = new THREE.Mesh(new THREE.CylinderGeometry(z.r, z.r, 1.1, 48, 1, true), wallMat);
        wall.position.y = 0.55;
        group.add(ring, wall);
        this.root.add(group);
        this.markers.set(z.name, { group, mat, wallMat });
      }
    }
    for (const z of zones) {
      const m = this.markers.get(z.name);
      const color = z.contested ? '#ffd23f' : z.owner < 0 ? '#e8edf2' : z.owner === playerTeam ? '#39c6ff' : '#ff5a36';
      m.mat.color.set(color);
      m.wallMat.color.set(color);
      m.wallMat.opacity = 0.09 + (z.cap || 0) * 0.16 + Math.sin(time * 3) * 0.02;
    }
  }

  // A yellow fence round every battle zone, following the ground.
  syncBattles(battles, world, time) {
    this.battleMarks ||= new Map();
    for (const [id, mark] of this.battleMarks) {
      if (battles.some((b) => b.id === id)) continue;
      this.root.remove(mark.group);
      for (const m of mark.group.children) {
        m.geometry.dispose();
        m.material.dispose();
      }
      this.battleMarks.delete(id);
    }
    for (const b of battles) {
      let mark = this.battleMarks.get(b.id);
      if (!mark) {
        const a = Math.atan2(b.z1 - b.z0, b.x1 - b.x0);
        const outline = [];
        const arc = (x, z, from) => {
          for (let i = 0; i <= 24; i++) {
            const t = from + (i / 24) * Math.PI;
            outline.push([x + Math.cos(t) * b.r, z + Math.sin(t) * b.r]);
          }
        };
        const side = (from, to) => {
          for (let i = 1; i < 16; i++) outline.push([from[0] + ((to[0] - from[0]) * i) / 16, from[1] + ((to[1] - from[1]) * i) / 16]);
        };
        arc(b.x1, b.z1, a - Math.PI / 2);
        const cos = Math.cos(a + Math.PI / 2) * b.r;
        const sin = Math.sin(a + Math.PI / 2) * b.r;
        side([b.x1 + cos, b.z1 + sin], [b.x0 + cos, b.z0 + sin]);
        arc(b.x0, b.z0, a + Math.PI / 2);
        side([b.x0 - cos, b.z0 - sin], [b.x1 - cos, b.z1 - sin]);
        const ribbon = (height, opacity) => {
          const points = [];
          const index = [];
          outline.forEach(([px, pz], i) => {
            const x = Math.max(-world.halfW, Math.min(world.halfW, px));
            const z = Math.max(-world.halfD, Math.min(world.halfD, pz));
            const y = world.groundAt(x, z);
            points.push(x, y + 0.04, z, x, y + height, z);
            const j = ((i + 1) % outline.length) * 2;
            index.push(i * 2, j, i * 2 + 1, j, j + 1, i * 2 + 1);
          });
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
          geo.setIndex(index);
          const mat = new THREE.MeshBasicMaterial({ color: '#ffd60a', transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
          return new THREE.Mesh(geo, mat);
        };
        mark = { group: new THREE.Group() };
        mark.group.add(ribbon(0.18, 0.9), ribbon(1.3, 0.14));
        this.root.add(mark.group);
        this.battleMarks.set(b.id, mark);
      }
      mark.group.children[1].material.opacity = 0.12 + Math.sin(time * 4) * 0.05;
    }
  }

  // Weapons lying where their owners fell.
  syncDrops(list, time) {
    const alive = new Set();
    let n = 0;
    for (const d of list) {
      const key = d.id + d.weapon;
      alive.add(key);
      let gun = this.drops.get(key);
      if (!gun) {
        gun = droppedGun(d.weapon, d.attach);
        shade(gun);
        gun.rotation.set(0, (d.id % 7) * 0.9, Math.PI / 2);
        this.root.add(gun);
        this.drops.set(key, gun);
      }
      gun.position.set(d.x, d.y + 0.06, d.z);
      if (n < MAX_RINGS) {
        this.dummy.position.set(d.x, d.y + 0.025, d.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.rings.setMatrixAt(n++, this.dummy.matrix);
      }
    }
    this.rings.count = n;
    this.rings.instanceMatrix.needsUpdate = true;
    this.rings.material.opacity = 0.3 + Math.sin(time * 4) * 0.15;
    for (const [key, gun] of this.drops) {
      if (alive.has(key)) continue;
      this.root.remove(gun);
      this.drops.delete(key);
    }
  }

  syncBarrages(barrages) {
    while (this.barrageRings.length < barrages.length) {
      const m = new THREE.Mesh(new THREE.RingGeometry(4.6, 5, 48), new THREE.MeshBasicMaterial({ color: '#ff3b30', transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2;
      this.root.add(m);
      this.barrageRings.push(m);
    }
    this.barrageRings.forEach((m, i) => {
      const b = barrages[i];
      m.visible = !!b;
      if (!b) return;
      m.position.set(b.x, 0.08, b.z);
      m.material.opacity = 0.4 + Math.sin(performance.now() * 0.02) * 0.3;
    });
  }

  update(dt) {
    this.gpu.update(dt);

    for (const l of this.lights) {
      l.t = Math.max(0, l.t - dt);
      l.light.intensity = l.power * (l.t / l.dur);
    }
  }

  dispose() {
    this.scene.remove(this.root);
    for (const gun of this.drops.values()) this.root.remove(gun);
    this.root.traverse((o) => {
      o.geometry?.dispose();
      if (o.material && !Array.isArray(o.material)) o.material.dispose();
    });
  }
}
