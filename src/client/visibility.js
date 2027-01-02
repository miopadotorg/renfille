// Works out which soldiers the camera can actually see, so that the rest are
// not drawn. It errs towards "seen": sample points are set wider than the body,
// so a soldier appears just before they round a corner, not after.
import * as THREE from 'three';
import { World } from '../sim/world.js';

const SHRINK = 0.03;

export class Visibility {
  constructor() {
    this.frustum = new THREE.Frustum();
    this.matrix = new THREE.Matrix4();
    this.sphere = new THREE.Sphere();
    this.eye = new THREE.Vector3();
    this.occluders = null;
  }

  setMap(map) {
    // Only plain blocks hide things. Barrels, tanks and rocks are rounder than
    // their collision boxes, so they are left out. The rest are shrunk a
    // touch, and gridded so that long sight lines stay cheap.
    const boxes = map.boxes.filter((b) => !b.ghost && !b.hidden && !b.shape).map((b) => ({
      x0: b.x0 + SHRINK, x1: b.x1 - SHRINK, y0: b.y0 + SHRINK, y1: b.y1 - SHRINK, z0: b.z0 + SHRINK, z1: b.z1 - SHRINK,
    }));
    this.occluders = new World(boxes, map.halfW, map.halfD, map.terrain);
  }

  look(camera) {
    camera.updateMatrixWorld();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
  }

  inView(x, y, z, radius) {
    this.sphere.center.set(x, y, z);
    this.sphere.radius = radius;
    return this.frustum.intersectsSphere(this.sphere);
  }

  // Is the straight line from the camera to (x, y, z) unobstructed?
  clear(x, y, z) {
    const { x: ox, y: oy, z: oz } = this.eye;
    const dx = x - ox;
    const dy = y - oy;
    const dz = z - oz;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return true;
    const hit = this.occluders.raycast(ox, oy, oz, dx / len, dy / len, dz / len, len);
    // Ground met right at the far end is the ground being stood on.
    return !hit || (hit.terrain && hit.t > len - 0.3);
  }

  // Whether any part of a soldier standing at `pos` shows.
  soldier(pos, height, yaw) {
    const { x, y, z } = pos;
    if (!this.inView(x, y + 0.9, z, 1.5)) return false;
    const dx = x - this.eye.x;
    const dz = z - this.eye.z;
    const d = Math.hypot(dx, dz) || 1;
    const sx = (-dz / d) * 0.8;
    const sz = (dx / d) * 0.8;
    if (this.clear(x, y + height * 0.75, z)
      || this.clear(x, y + height + 0.12, z)
      || this.clear(x + sx, y + height * 0.75, z + sz)
      || this.clear(x - sx, y + height * 0.75, z - sz)) return true;
    // Far off, the lower half is not worth the extra looks.
    if (d > 50) return false;
    return this.clear(x + sx, y + 0.4, z + sz)
      || this.clear(x - sx, y + 0.4, z - sz)
      || this.clear(x - Math.sin(yaw) * 0.7, y + height * 0.7, z - Math.cos(yaw) * 0.7)
      || this.clear(x, y + 0.2, z);
  }
}
