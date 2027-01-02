// A heightfield shared by collision, navigation and rendering. Each 1 m cell is
// two triangles, split the same way everywhere, so the mesh on screen is exactly
// the ground that is walked on.
import { makeRng } from '../core/math.js';

// Cells along the side of a block that rays can skip whole.
const BLOCK = 8;

export class Terrain {
  constructor(halfW, halfD, heights, cell = 1) {
    this.halfW = halfW;
    this.halfD = halfD;
    this.cell = cell;
    this.cols = Math.round((halfW * 2) / cell) + 1;
    this.rows = Math.round((halfD * 2) / cell) + 1;
    this.heights = heights;
    this.max = heights.reduce((a, b) => Math.max(a, b), 0);
    // The highest ground in each block of cells, so that a ray passing over the
    // top of one can skip it.
    this.blockCols = Math.ceil((this.cols - 1) / BLOCK);
    this.blockRows = Math.ceil((this.rows - 1) / BLOCK);
    this.peaks = new Float32Array(this.blockCols * this.blockRows).fill(-Infinity);
    for (let iz = 0; iz < this.rows; iz++) {
      for (let ix = 0; ix < this.cols; ix++) {
        const h = this.at(ix, iz);
        // Points on a seam belong to the blocks on both sides.
        for (let r = Math.max(0, Math.ceil(iz / BLOCK) - 1); r <= Math.min(this.blockRows - 1, Math.floor(iz / BLOCK)); r++) {
          for (let c = Math.max(0, Math.ceil(ix / BLOCK) - 1); c <= Math.min(this.blockCols - 1, Math.floor(ix / BLOCK)); c++) {
            const k = r * this.blockCols + c;
            if (h > this.peaks[k]) this.peaks[k] = h;
          }
        }
      }
    }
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

  // The lowest ground under a footprint centred on (x, z), felt for at least
  // every metre so that a long box does not bridge a dip.
  lowestUnder(x, z, w, d) {
    const nx = Math.max(2, Math.ceil(w));
    const nz = Math.max(2, Math.ceil(d));
    let low = Infinity;
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= nz; j++) low = Math.min(low, this.heightAt(x + (i / nx - 0.5) * w, z + (j / nz - 0.5) * d));
    }
    return low;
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
    if (from > to) return null;
    if (oy + dy * from < this.heightAt(ox + dx * from, oz + dz * from)) return from;
    const u = (ox + this.halfW) / this.cell;
    const v = (oz + this.halfD) / this.cell;
    const du = dx / this.cell;
    const dv = dz / this.cell;
    const overU = BLOCK / Math.abs(du);
    const overV = BLOCK / Math.abs(dv);
    let c = Math.floor((u + du * from) / BLOCK);
    let r = Math.floor((v + dv * from) / BLOCK);
    let nextU = du ? ((c + (du > 0 ? 1 : 0)) * BLOCK - u) / du : Infinity;
    let nextV = dv ? ((r + (dv > 0 ? 1 : 0)) * BLOCK - v) / dv : Infinity;
    for (let t = from; ;) {
      const end = Math.min(nextU, nextV, to);
      const row = r < 0 ? 0 : r >= this.blockRows ? this.blockRows - 1 : r;
      const col = c < 0 ? 0 : c >= this.blockCols ? this.blockCols - 1 : c;
      if (oy + dy * (dy < 0 ? end : t) < this.peaks[row * this.blockCols + col]) {
        const hit = this.descend(ox, oy, oz, dx, dy, dz, u, v, du, dv, t, end);
        if (hit !== null) return hit;
      }
      if (end >= to) return null;
      if (nextU < nextV) {
        c += du > 0 ? 1 : -1;
        nextU += overU;
      } else {
        r += dv > 0 ? 1 : -1;
        nextV += overV;
      }
      t = end;
    }
  }

  // Follows the ray from edge to edge of the ground triangles. Between two edges
  // both are straight lines, so this finds the exact crossing and no crest is
  // thin enough to slip past.
  descend(ox, oy, oz, dx, dy, dz, u, v, du, dv, from, to) {
    const dw = du + dv;
    const first = (p, d) => (d ? ((d > 0 ? Math.floor(p + d * from) + 1 : Math.ceil(p + d * from) - 1) - p) / d : Infinity);
    let atU = first(u, du);
    let atV = first(v, dv);
    let atW = first(u + v, dw);
    const overU = 1 / Math.abs(du);
    const overV = 1 / Math.abs(dv);
    const overW = 1 / Math.abs(dw);
    let t = from;
    let gap = oy + dy * t - this.heightAt(ox + dx * t, oz + dz * t);
    for (;;) {
      const next = Math.min(atU, atV, atW, to);
      const left = oy + dy * next - this.heightAt(ox + dx * next, oz + dz * next);
      if (left < 0) return gap <= 0 ? t : t + ((next - t) * gap) / (gap - left);
      if (next >= to) return null;
      if (atU <= next) atU += overU;
      if (atV <= next) atV += overV;
      if (atW <= next) atW += overW;
      t = next;
      gap = left;
    }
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

// Lowers hills until every slope can be walked and every flat is level across
// its whole circle. Limiting slopes alone would eat into the edge of a flat that
// stands above its surroundings, and leave whatever is built on it in the air.
// Flats are [x, z, radius] in metres, on a grid of 1 m cells.
export function levelGround(heights, cols, rows, flats, rise, lowest = 0) {
  limitSlopes(heights, cols, rows, rise);
  const discs = flats.map(([x, z, r]) => {
    const cells = [];
    const cx = x + (cols - 1) / 2;
    const cz = z + (rows - 1) / 2;
    for (let iz = Math.max(0, Math.ceil(cz - r)); iz <= Math.min(rows - 1, cz + r); iz++) {
      for (let ix = Math.max(0, Math.ceil(cx - r)); ix <= Math.min(cols - 1, cx + r); ix++) {
        if (Math.hypot(ix - cx, iz - cz) <= r) cells.push(iz * cols + ix);
      }
    }
    return cells;
  });
  // Settling one flat can lower the edge of another, but heights only ever
  // drop, so this comes to rest within a few rounds.
  for (let round = 0; round < 20; round++) {
    let moved = false;
    for (const cells of discs) {
      let low = Infinity;
      let high = -Infinity;
      for (const i of cells) {
        if (heights[i] < low) low = heights[i];
        if (heights[i] > high) high = heights[i];
      }
      if (high - low < 1e-4) continue;
      low = Math.max(low, lowest);
      for (const i of cells) heights[i] = low;
      moved = true;
    }
    if (!moved) return;
    limitSlopes(heights, cols, rows, rise);
  }
}
