// What the drop looks like: the transport plane and a parachute over everyone
// coming down. One draw for each plane and one for all the parachutes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TEAM_COLORS } from './characters.js';

// Paints a piece one colour and puts it in place.
function part(geo, colour, x, y, z, rx = 0, ry = 0, rz = 0) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
  const c = new THREE.Color(colour);
  const data = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < data.length; i += 3) data.set([c.r, c.g, c.b], i);
  g.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return g;
}

// A high-winged transport, nose towards +Z.
function planeGeometry() {
  const hull = '#5d6773';
  const dark = '#343b45';
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const parts = [
    part(new THREE.CylinderGeometry(1.9, 1.9, 13, 14), hull, 0, 0, 0, Math.PI / 2),
    part(new THREE.SphereGeometry(1.9, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), dark, 0, 0, 6.5, Math.PI / 2),
    part(new THREE.CylinderGeometry(0.5, 1.9, 6, 14), hull, 0, 0.65, -9.3, -Math.PI / 2 - 0.22),
    part(box(27, 0.35, 3.2), hull, 0, 1.9, 0.8),
    part(box(10, 0.25, 1.9), hull, 0, 1.5, -11.2),
    part(box(0.3, 4.4, 2.6), hull, 0, 3.3, -11.2, -0.35),
    part(box(2.4, 0.9, 7), dark, 0, -1.6, 0),
  ];
  for (const x of [-9, -4.6, 4.6, 9]) {
    parts.push(part(new THREE.CylinderGeometry(0.55, 0.65, 2.8, 10), dark, x, 1.4, 2.2, Math.PI / 2));
    parts.push(part(new THREE.CircleGeometry(1.6, 16), '#8e99a6', x, 1.4, 3.7));
  }
  return mergeGeometries(parts, false);
}

// A canopy and its four lines, hung from a soldier's shoulders.
function chuteGeometry() {
  const canopy = new THREE.SphereGeometry(2.1, 16, 5, 0, Math.PI * 2, 0, Math.PI * 0.34);
  canopy.scale(1, 0.75, 0.8);
  const parts = [part(canopy, '#ffffff', 0, 3.1, 0)];
  const line = new THREE.Vector3();
  const from = new THREE.Vector3();
  // From the shoulders out to the four corners, clear of the wearer's view.
  for (const [x, z] of [[-1.6, -0.8], [1.6, -0.8], [-1.6, 0.8], [1.6, 0.8]]) {
    from.set(Math.sign(x) * 0.22, 1.45, 0);
    line.set(x, 4, z).sub(from);
    const g = new THREE.CylinderGeometry(0.012, 0.012, line.length(), 3).toNonIndexed();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), line.clone().normalize()));
    parts.push(part(g, '#30343a', (x + from.x) / 2, (4 + from.y) / 2, z / 2));
  }
  return mergeGeometries(parts, false);
}

export class DropFx {
  constructor(scene) {
    this.scene = scene;
    this.planeGeo = planeGeometry();
    const metal = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    // The round's plane and up to two passing ones.
    this.planes = [0, 1, 2].map(() => {
      const m = new THREE.Mesh(this.planeGeo, metal);
      m.visible = false;
      scene.add(m);
      return m;
    });
    this.passes = [];
    this.chutes = null;
    this.spot = new THREE.Object3D();
    this.tints = TEAM_COLORS.map((c) => new THREE.Color(c).lerp(new THREE.Color('#ffffff'), 0.25));
  }

  setSize(count) {
    if (this.chutes?.instanceMatrix.count === count) return;
    if (this.chutes) {
      this.scene.remove(this.chutes);
      this.chutes.dispose();
    } else {
      this.chuteGeo = chuteGeometry();
      this.cloth = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: '#1b1b1b' });
    }
    this.chutes = new THREE.InstancedMesh(this.chuteGeo, this.cloth, count);
    this.chutes.frustumCulled = false;
    this.chutes.count = 0;
    for (let i = 0; i < count; i++) this.chutes.setColorAt(i, this.tints[0]);
    this.scene.add(this.chutes);
  }

  clear() {
    this.passes.length = 0;
    for (const p of this.planes) p.visible = false;
    if (this.chutes) this.chutes.count = 0;
  }

  // A plane for someone coming back, unless one is already passing there.
  pass(air) {
    const near = this.passes.some((p) => Math.hypot(p.x - air.from.x, p.z - air.from.z) < 60 && air.at - p.at < 2);
    if (near && !air.own) return;
    if (this.passes.length >= 2) {
      if (!air.own) return;
      this.passes.shift();
    }
    this.passes.push({ x: air.from.x, y: air.from.y, z: air.from.z, dx: air.dx, dz: air.dz, speed: air.speed, at: air.at });
  }

  place(mesh, path, t) {
    mesh.visible = true;
    mesh.position.set(path.x + path.dx * path.speed * t, path.y + 3.5, path.z + path.dz * path.speed * t);
    mesh.rotation.y = Math.atan2(path.dx, path.dz);
  }

  // `who` is everyone to hang parachutes over, and `places` where they are drawn.
  update(time, flight, who, places) {
    const round = this.planes[0];
    const t = flight ? time - flight.at : 0;
    if (flight && t > -2 && t * flight.speed < flight.length * 1.8) this.place(round, flight, t);
    else round.visible = false;
    this.passes = this.passes.filter((p) => time - p.at < 5);
    for (let i = 0; i < 2; i++) {
      const p = this.passes[i];
      if (p) this.place(this.planes[i + 1], p, time - p.at);
      else this.planes[i + 1].visible = false;
    }
    let n = 0;
    for (let i = 0; i < who.length; i++) {
      const s = who[i];
      if (!s.alive || !s.air?.chute) continue;
      this.spot.position.copy(places[i].root.position);
      this.spot.rotation.set(Math.sin(time * 2 + i) * 0.06, places[i].root.rotation.y, Math.sin(time * 1.6 + i * 2) * 0.08);
      this.spot.updateMatrix();
      this.chutes.setMatrixAt(n, this.spot.matrix);
      this.chutes.setColorAt(n, this.tints[s.team]);
      n++;
    }
    this.chutes.count = n;
    if (n) {
      this.chutes.instanceMatrix.needsUpdate = true;
      this.chutes.instanceColor.needsUpdate = true;
    }
  }
}
