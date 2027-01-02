// Works out which soldiers the camera can actually see, so that the rest are
// not drawn. It errs towards "seen": sample points are set wider than the body,
// so a soldier appears just before they round a corner, not after.
import * as THREE from 'three';

const SHRINK = 0.03;

export class Visibility {
  constructor() {
    this.frustum = new THREE.Frustum();
    this.matrix = new THREE.Matrix4();
    this.sphere = new THREE.Sphere();
    this.eye = new THREE.Vector3();
    this.boxes = [];
    this.terrain = null;
  }

  setMap(map, world) {
    this.terrain = world.terrain;
    // Only plain blocks hide things. Barrels, tanks and rocks are rounder than
    // their collision boxes, so they are left out.
    this.boxes = map.boxes.filter((b) => !b.ghost && !b.hidden && !b.shape);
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
    const ix = 1 / (dx || 1e-12);
    const iy = 1 / (dy || 1e-12);
    const iz = 1 / (dz || 1e-12);
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      let t0 = (b.x0 + SHRINK - ox) * ix;
      let t1 = (b.x1 - SHRINK - ox) * ix;
      let near = Math.min(t0, t1);
      let far = Math.max(t0, t1);
      t0 = (b.y0 + SHRINK - oy) * iy;
      t1 = (b.y1 - SHRINK - oy) * iy;
      near = Math.max(near, Math.min(t0, t1));
      far = Math.min(far, Math.max(t0, t1));
      t0 = (b.z0 + SHRINK - oz) * iz;
      t1 = (b.z1 - SHRINK - oz) * iz;
      near = Math.max(near, Math.min(t0, t1));
      far = Math.min(far, Math.max(t0, t1));
      if (near <= far && near > 0 && near < 1) return false;
    }
    if (this.terrain) {
      const len = Math.hypot(dx, dy, dz) || 1;
      const t = this.terrain.raycast(ox, oy, oz, dx / len, dy / len, dz / len, len);
      if (t !== null && t < len - 0.3) return false;
    }
    return true;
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
    return this.clear(x, y + height * 0.75, z)
      || this.clear(x, y + height + 0.12, z)
      || this.clear(x + sx, y + height * 0.75, z + sz)
      || this.clear(x - sx, y + height * 0.75, z - sz)
      || this.clear(x + sx, y + 0.4, z + sz)
      || this.clear(x - sx, y + 0.4, z - sz)
      || this.clear(x - Math.sin(yaw) * 0.7, y + height * 0.7, z - Math.cos(yaw) * 0.7)
      || this.clear(x, y + 0.2, z);
  }
}
