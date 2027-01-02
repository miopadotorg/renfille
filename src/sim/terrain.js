// A heightfield shared by collision, navigation and rendering. Each 1 m cell is
// two triangles, split the same way everywhere, so the mesh on screen is exactly
// the ground that is walked on.
import { makeRng } from '../core/math.js';

export class Terrain {
  constructor(halfW, halfD, heights, cell = 1) {
    this.halfW = halfW;
    this.halfD = halfD;
    this.cell = cell;
    this.cols = Math.round((halfW * 2) / cell) + 1;
    this.rows = Math.round((halfD * 2) / cell) + 1;
    this.heights = heights;
    this.max = heights.reduce((a, b) => Math.max(a, b), 0);
    // How finely a ray feels for the ground, in metres.
    this.stride = 0.4;
  }

  at(ix, iz) {
    return this.heights[iz * this.cols + ix];
  }

  // The cell under (x, z) and the position inside it.
  locate(x, z) {
    const u = Math.max(0, Math.min(this.cols - 1.000001, (x + this.halfW) / this.cell));
    const v = Math.max(0, Math.min(this.rows - 1.000001, (z + this.halfD) / this.cell));
    const ix = Math.floor(u);
    const iz = Math.floor(v);
    return [ix, iz, u - ix, v - iz];
  }

  heightAt(x, z) {
    let u = (x + this.halfW) / this.cell;
    let v = (z + this.halfD) / this.cell;
    u = u < 0 ? 0 : u > this.cols - 1.000001 ? this.cols - 1.000001 : u;
    v = v < 0 ? 0 : v > this.rows - 1.000001 ? this.rows - 1.000001 : v;
    const ix = u | 0;
    const iz = v | 0;
    const fx = u - ix;
    const fz = v - iz;
    if (fx + fz <= 1) {
      const h = this.at(ix, iz);
      return h + (this.at(ix + 1, iz) - h) * fx + (this.at(ix, iz + 1) - h) * fz;
    }
    const h = this.at(ix + 1, iz + 1);
    return h + (this.at(ix, iz + 1) - h) * (1 - fx) + (this.at(ix + 1, iz) - h) * (1 - fz);
  }

  normalAt(x, z) {
    const [ix, iz, fx, fz] = this.locate(x, z);
    const low = fx + fz <= 1;
    const dx = (low ? this.at(ix + 1, iz) - this.at(ix, iz) : this.at(ix + 1, iz + 1) - this.at(ix, iz + 1)) / this.cell;
    const dz = (low ? this.at(ix, iz + 1) - this.at(ix, iz) : this.at(ix + 1, iz + 1) - this.at(ix + 1, iz)) / this.cell;
    const l = Math.hypot(dx, 1, dz);
    return { x: -dx / l, y: 1 / l, z: -dz / l };
  }

  // Distance along a normalised ray to the ground, or null within maxDist.
  raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    let from = 0;
    let to = maxDist;
    // Only the part of the ray below the highest peak can touch anything.
    if (oy > this.max) {
      if (dy >= 0) return null;
      from = (this.max - oy) / dy;
    } else if (dy > 0) {
      to = Math.min(to, (this.max - oy) / dy);
    }
    const above = (t) => oy + dy * t - this.heightAt(ox + dx * t, oz + dz * t);
    if (from > to) return null;
    if (above(from) < 0) return from;
    for (let t = from; t < to;) {
      const next = Math.min(to, t + this.stride);
      if (above(next) < 0) {
        let lo = t;
        let hi = next;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) / 2;
          if (above(mid) < 0) hi = mid;
          else lo = mid;
        }
        return hi;
      }
      t = next;
    }
    return null;
  }
}

// Smooth value noise, a few octaves deep, in 0..1.
export function makeNoise(seed) {
  const rng = makeRng(seed);
  const table = Float32Array.from({ length: 1024 }, () => rng());
  const lattice = (x, y) => table[(Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 22];
  const value = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = lattice(ix, iy) + (lattice(ix + 1, iy) - lattice(ix, iy)) * fx;
    const b = lattice(ix, iy + 1) + (lattice(ix + 1, iy + 1) - lattice(ix, iy + 1)) * fx;
    return a + (b - a) * fy;
  };
  return (x, y, octaves = 4) => {
    let sum = 0;
    let amp = 0.5;
    let total = 0;
    for (let i = 0; i < octaves; i++) {
      sum += value(x, y) * amp;
      total += amp;
      amp *= 0.5;
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 9.7;
    }
    return sum / total;
  };
}

// Lowers any ground steeper than `rise` metres per metre, so that every slope
// can be walked.
export function limitSlopes(heights, cols, rows, rise) {
  const diag = rise * Math.SQRT2;
  const pass = (dir) => {
    for (let k = 0; k < rows; k++) {
      const iz = dir > 0 ? k : rows - 1 - k;
      for (let j = 0; j < cols; j++) {
        const ix = dir > 0 ? j : cols - 1 - j;
        const i = iz * cols + ix;
        const px = ix - dir;
        const pz = iz - dir;
        const inX = px >= 0 && px < cols;
        const inZ = pz >= 0 && pz < rows;
        let h = heights[i];
        if (inX) h = Math.min(h, heights[iz * cols + px] + rise);
        if (inZ) {
          h = Math.min(h, heights[pz * cols + ix] + rise);
          if (inX) h = Math.min(h, heights[pz * cols + px] + diag);
          const qx = ix + dir;
          if (qx >= 0 && qx < cols) h = Math.min(h, heights[pz * cols + qx] + diag);
        }
        heights[i] = h;
      }
    }
  };
  pass(1);
  pass(-1);
  pass(1);
  pass(-1);
}
