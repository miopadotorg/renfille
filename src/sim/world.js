// Static level geometry: axis-aligned boxes with a uniform XZ grid for overlap
// queries and a slab-test raycast. The floor is the plane y = 0, or a heightfield.

const CELL = 4;
// Past this many boxes a ray only tests the ones in the grid cells it crosses.
const MANY = 220;
// Marks the boxes a ray has already met. Counted across all worlds, because two
// of them can be built from the same boxes.
let stamps = 0;

export class World {
  constructor(boxes, halfW, halfD, terrain = null) {
    this.terrain = terrain;
    this.boxes = boxes;
    this.halfW = halfW;
    this.halfD = halfD;
    this.cols = Math.ceil((halfW * 2) / CELL) + 2;
    this.rows = Math.ceil((halfD * 2) / CELL) + 2;
    this.grid = Array.from({ length: this.cols * this.rows }, () => []);
    for (const b of boxes) {
      const [c0, r0, c1, r1] = this.cellRange(b.x0, b.z0, b.x1, b.z1);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.grid[r * this.cols + c].push(b);
    }
  }

  cellRange(x0, z0, x1, z1) {
    const cx = (x) => Math.max(0, Math.min(this.cols - 1, Math.floor((x + this.halfW) / CELL) + 1));
    const cz = (z) => Math.max(0, Math.min(this.rows - 1, Math.floor((z + this.halfD) / CELL) + 1));
    return [cx(x0), cz(z0), cx(x1), cz(z1)];
  }

  // Calls fn(box) for each box overlapping the volume; stops when fn returns true.
  forOverlaps(x0, y0, z0, x1, y1, z1, fn) {
    const [c0, r0, c1, r1] = this.cellRange(x0, z0, x1, z1);
    const multi = c0 !== c1 || r0 !== r1;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = this.grid[r * this.cols + c];
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (b.x0 >= x1 || b.x1 <= x0 || b.y0 >= y1 || b.y1 <= y0 || b.z0 >= z1 || b.z1 <= z0) continue;
          // A box lying across several cells counts in the first of them only.
          if (multi && ((c > c0 && b.x0 + this.halfW < (c - 1) * CELL) || (r > r0 && b.z0 + this.halfD < (r - 1) * CELL))) continue;
          if (fn(b)) return b;
        }
      }
    }
    return null;
  }

  overlaps(x0, y0, z0, x1, y1, z1) {
    const [c0, r0, c1, r1] = this.cellRange(x0, z0, x1, z1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = this.grid[r * this.cols + c];
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (b.x0 < x1 && b.x1 > x0 && b.y0 < y1 && b.y1 > y0 && b.z0 < z1 && b.z1 > z0) return true;
        }
      }
    }
    return false;
  }

  groundAt(x, z) {
    return this.terrain ? this.terrain.heightAt(x, z) : 0;
  }

  // Highest surface under the point (x, z) that is not above maxY.
  supportHeight(x, z, maxY, margin = 0.09) {
    let best = this.groundAt(x, z);
    const [c, r] = this.cellRange(x, z, x, z);
    for (const b of this.grid[r * this.cols + c]) {
      // A small footprint so hairline gaps between boxes do not count as holes.
      if (x < b.x0 - margin || x > b.x1 + margin || z < b.z0 - margin || z > b.z1 + margin) continue;
      if (b.y1 <= maxY && b.y1 > best) best = b.y1;
    }
    return best;
  }

  // The boxes in the cells under a ray, nearest cells first, stopping once
  // nothing further on could be closer than `reach(t)` says.
  alongRay(ox, oz, dx, dz, maxDist, test) {
    const stamp = ++stamps;
    let c = Math.floor((ox + this.halfW) / CELL) + 1;
    let r = Math.floor((oz + this.halfD) / CELL) + 1;
    const stepC = dx > 0 ? 1 : -1;
    const stepR = dz > 0 ? 1 : -1;
    let nextX = dx ? ((c - (dx > 0 ? 0 : 1)) * CELL - this.halfW - ox) / dx : Infinity;
    let nextZ = dz ? ((r - (dz > 0 ? 0 : 1)) * CELL - this.halfD - oz) / dz : Infinity;
    const overX = dx ? CELL / Math.abs(dx) : Infinity;
    const overZ = dz ? CELL / Math.abs(dz) : Infinity;
    for (;;) {
      const cell = this.grid[Math.max(0, Math.min(this.rows - 1, r)) * this.cols + Math.max(0, Math.min(this.cols - 1, c))];
      let best = maxDist;
      for (let i = 0; i < cell.length; i++) {
        const b = cell[i];
        if (b.stamp !== stamp) {
          b.stamp = stamp;
          best = test(b);
        } else best = test(null);
      }
      if (!cell.length) best = test(null);
      const exit = Math.min(nextX, nextZ);
      if (exit >= best || exit >= maxDist) return;
      if (nextX < nextZ) {
        c += stepC;
        nextX += overX;
      } else {
        r += stepR;
        nextZ += overZ;
      }
    }
  }

  // Direction must be normalised. Returns {t, box, nx, ny, nz} or null.
  raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    let bestT = maxDist;
    let hit = null;
    let axis = 1;
    const ix = 1 / (dx || 1e-12);
    const iy = 1 / (dy || 1e-12);
    const iz = 1 / (dz || 1e-12);
    const test = (b) => {
      if (!b || b.ghost) return bestT;
      let t0 = (b.x0 - ox) * ix;
      let t1 = (b.x1 - ox) * ix;
      if (t0 > t1) [t0, t1] = [t1, t0];
      let u0 = (b.y0 - oy) * iy;
      let u1 = (b.y1 - oy) * iy;
      if (u0 > u1) [u0, u1] = [u1, u0];
      let w0 = (b.z0 - oz) * iz;
      let w1 = (b.z1 - oz) * iz;
      if (w0 > w1) [w0, w1] = [w1, w0];
      const tNear = Math.max(t0, u0, w0);
      const tFar = Math.min(t1, u1, w1);
      if (tNear > tFar || tFar < 0 || tNear >= bestT || tNear < 0) return bestT;
      bestT = tNear;
      hit = b;
      axis = tNear === t0 ? 0 : tNear === u0 ? 1 : 2;
      return bestT;
    };
    if (this.boxes.length > MANY) this.alongRay(ox, oz, dx, dz, maxDist, test);
    else for (let i = 0; i < this.boxes.length; i++) test(this.boxes[i]);
    if (this.terrain) {
      const tg = this.terrain.raycast(ox, oy, oz, dx, dy, dz, bestT);
      if (tg !== null && tg < bestT) {
        const n = this.terrain.normalAt(ox + dx * tg, oz + dz * tg);
        return { t: tg, box: null, terrain: true, nx: n.x, ny: n.y, nz: n.z };
      }
    } else if (dy < 0) {
      // Floor plane.
      const tf = -oy / dy;
      if (tf >= 0 && tf < bestT) return { t: tf, box: null, nx: 0, ny: 1, nz: 0 };
    }
    if (!hit) return null;
    return {
      t: bestT,
      box: hit,
      nx: axis === 0 ? -Math.sign(dx) : 0,
      ny: axis === 1 ? -Math.sign(dy) : 0,
      nz: axis === 2 ? -Math.sign(dz) : 0,
    };
  }

  lineOfSight(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return true;
    return this.raycast(a.x, a.y, a.z, dx / len, dy / len, dz / len, len) === null;
  }
}
