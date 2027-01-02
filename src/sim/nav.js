// Multi-level navigation grid built from the level boxes, with A* and path
// smoothing. A node is a spot where a soldier can stand.

export const NAV_CELL = 0.7;
const RADIUS = 0.36;
const STEP = 0.46;
const HEIGHT = 1.8;
const MAX_DROP = 3.6;

export class NavGrid {
  constructor(world, cell = NAV_CELL) {
    this.world = world;
    this.cell = cell;
    this.big = cell > NAV_CELL;
    this.cols = Math.floor((world.halfW * 2) / cell);
    this.rows = Math.floor((world.halfD * 2) / cell);
    this.cells = new Array(this.cols * this.rows);
    this.nodes = [];
    this.build();
    this.prune();
    this.g = new Float32Array(this.nodes.length);
    this.f = new Float32Array(this.nodes.length);
    this.came = new Int32Array(this.nodes.length);
    this.mark = new Uint32Array(this.nodes.length);
    this.closed = new Uint32Array(this.nodes.length);
    this.gen = 0;
  }

  cellX(ix) {
    return -this.world.halfW + (ix + 0.5) * this.cell;
  }
  cellZ(iz) {
    return -this.world.halfD + (iz + 0.5) * this.cell;
  }

  // Can a soldier stand with feet at (x, y, z)? Low steps are ignored.
  clear(x, y, z) {
    const w = this.world;
    if (Math.abs(x) > w.halfW - RADIUS || Math.abs(z) > w.halfD - RADIUS) return false;
    return !w.overlaps(x - RADIUS, y + STEP + 0.01, z - RADIUS, x + RADIUS, y + HEIGHT, z + RADIUS);
  }

  build() {
    const w = this.world;
    for (let iz = 0; iz < this.rows; iz++) {
      for (let ix = 0; ix < this.cols; ix++) {
        const x = this.cellX(ix);
        const z = this.cellZ(iz);
        const base = w.groundAt(x, z);
        const heights = [base];
        w.forOverlaps(x - 0.01, -1, z - 0.01, x + 0.01, 30, z + 0.01, (b) => {
          if (!b.noStand && b.y1 > base + 0.01 && b.y1 < base + 9) heights.push(b.y1);
          return false;
        });
        heights.sort((a, b) => a - b);
        const list = [];
        let last = -10;
        for (const y of heights) {
          if (y - last < 0.05) continue;
          // The point itself must not be buried inside a box.
          if (w.overlaps(x - 0.01, y + 0.02, z - 0.01, x + 0.01, y + STEP, z + 0.01)) continue;
          if (!this.clear(x, y, z)) continue;
          last = y;
          const node = { id: this.nodes.length, ix, iz, x, y, z, links: [], open: 0 };
          this.nodes.push(node);
          list.push(node);
        }
        this.cells[iz * this.cols + ix] = list;
      }
    }
    const dirs = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];
    for (const a of this.nodes) {
      for (const [dx, dz] of dirs) {
        const jx = a.ix + dx;
        const jz = a.iz + dz;
        if (jx < 0 || jz < 0 || jx >= this.cols || jz >= this.rows) continue;
        for (const b of this.cells[jz * this.cols + jx]) {
          const kind = this.walkKind(a, b);
          if (!kind) continue;
          // No diagonal corner cutting.
          if (dx && dz) {
            const side1 = this.cells[a.iz * this.cols + jx];
            const side2 = this.cells[jz * this.cols + a.ix];
            if (!side1.some((n) => Math.abs(n.y - a.y) < 0.6) || !side2.some((n) => Math.abs(n.y - a.y) < 0.6)) continue;
          }
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          a.links.push({ to: b.id, cost: len + (kind === 'drop' ? 1.5 : Math.abs(b.y - a.y) * 0.5), drop: kind === 'drop' });
          if (kind === 'walk' && Math.abs(b.y - a.y) < 0.6) a.open++;
        }
      }
    }
  }

  bare(n) {
    return Math.abs(n.y - this.world.groundAt(n.x, n.z)) < 0.01;
  }

  // 'walk', 'drop' or null for a straight move from node a to node b.
  walkKind(a, b) {
    const dy = b.y - a.y;
    if (dy < -MAX_DROP) return null;
    // Open ground on a big map needs no step-by-step check.
    if (this.big && this.bare(a) && this.bare(b) && !this.world.overlaps(
      Math.min(a.x, b.x) - RADIUS, Math.min(a.y, b.y) - 1, Math.min(a.z, b.z) - RADIUS,
      Math.max(a.x, b.x) + RADIUS, Math.max(a.y, b.y) + HEIGHT, Math.max(a.z, b.z) + RADIUS,
    )) return 'walk';
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(2, Math.ceil(dist / 0.15));
    let y = a.y;
    let dropped = false;
    for (let i = 1; i <= n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n;
      const z = a.z + ((b.z - a.z) * i) / n;
      // The end point uses the exact surface, matching how nodes are placed.
      const ground = this.world.supportHeight(x, z, y + STEP, i === n ? 0 : 0.09);
      if (ground < y - STEP) dropped = true;
      // While falling the body is still at the old height.
      if (!this.clear(x, Math.max(ground, dropped ? a.y - 0.4 : ground), z)) return null;
      y = ground;
    }
    if (Math.abs(y - b.y) > 0.06) return null;
    return dropped ? 'drop' : 'walk';
  }

  // Keep only nodes that can be reached from the main area and can get back.
  prune() {
    const nodes = this.nodes;
    const back = nodes.map(() => []);
    for (const a of nodes) for (const l of a.links) back[l.to].push(a.id);
    const flood = (start, neighbors) => {
      const seen = new Uint8Array(nodes.length);
      const stack = [start];
      seen[start] = 1;
      let count = 1;
      while (stack.length) {
        const id = stack.pop();
        for (const nb of neighbors(id)) {
          if (seen[nb]) continue;
          seen[nb] = 1;
          count++;
          stack.push(nb);
        }
      }
      return { seen, count };
    };
    const tried = new Uint8Array(nodes.length);
    let best = null;
    let bestCount = 0;
    for (let s = 0; s < nodes.length; s++) {
      if (tried[s] || nodes[s].y > this.world.groundAt(nodes[s].x, nodes[s].z) + 0.01) continue;
      const fwd = flood(s, (id) => nodes[id].links.map((l) => l.to));
      const rev = flood(s, (id) => back[id]);
      const comp = new Uint8Array(nodes.length);
      let count = 0;
      for (let i = 0; i < nodes.length; i++) {
        if (fwd.seen[i] && rev.seen[i]) {
          comp[i] = 1;
          tried[i] = 1;
          count++;
        }
      }
      if (count > bestCount) {
        bestCount = count;
        best = comp;
      }
      if (bestCount > nodes.length / 2) break;
    }
    const remap = new Int32Array(nodes.length).fill(-1);
    const kept = [];
    for (let i = 0; i < nodes.length; i++) {
      if (best && best[i]) {
        remap[i] = kept.length;
        kept.push(nodes[i]);
      }
    }
    for (const n of kept) {
      n.links = n.links.filter((l) => remap[l.to] >= 0).map((l) => ({ ...l, to: remap[l.to] }));
      n.id = remap[n.id];
    }
    this.nodes = kept;
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = [];
    for (const n of kept) this.cells[n.iz * this.cols + n.ix].push(n);
  }

  nearest(p, maxRing = 6) {
    const ix = Math.floor((p.x + this.world.halfW) / this.cell);
    const iz = Math.floor((p.z + this.world.halfD) / this.cell);
    let best = null;
    let bestD = Infinity;
    for (let ring = 0; ring <= maxRing; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const jx = ix + dx;
          const jz = iz + dz;
          if (jx < 0 || jz < 0 || jx >= this.cols || jz >= this.rows) continue;
          for (const n of this.cells[jz * this.cols + jx]) {
            const d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2 + ((n.y - p.y) * 3) ** 2;
            if (d < bestD) {
              bestD = d;
              best = n;
            }
          }
        }
      }
      // One extra ring after the first hit catches closer diagonal nodes.
      if (best && ring >= 1 && bestD < (ring * this.cell) ** 2) break;
    }
    return best;
  }

  // A* from a to b (positions). extraCost(node) adds a per-node penalty.
  findPath(a, b, extraCost) {
    const start = this.nearest(a);
    const goal = this.nearest(b);
    if (!start || !goal) return null;
    const { nodes, g, f, came, mark, closed } = this;
    const gen = ++this.gen;
    const heap = [start.id];
    g[start.id] = 0;
    f[start.id] = 0;
    came[start.id] = -1;
    mark[start.id] = gen;
    const less = (i, j) => f[heap[i]] < f[heap[j]];
    const swap = (i, j) => {
      const t = heap[i];
      heap[i] = heap[j];
      heap[j] = t;
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && less(l, m)) m = l;
          if (r < heap.length && less(r, m)) m = r;
          if (m === i) break;
          swap(i, m);
          i = m;
        }
      }
      return top;
    };
    const push = (id) => {
      heap.push(id);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!less(i, p)) break;
        swap(i, p);
        i = p;
      }
    };
    while (heap.length) {
      const id = pop();
      if (closed[id] === gen) continue;
      closed[id] = gen;
      if (id === goal.id) {
        const path = [];
        for (let c = id; c !== -1; c = came[c]) path.push(nodes[c]);
        path.reverse();
        // On a big map only the stretch about to be walked is straightened.
        if (this.big && path.length > 24) return [...this.smooth(path.slice(0, 24)), ...path.slice(24)];
        return this.smooth(path);
      }
      const node = nodes[id];
      for (const link of node.links) {
        const to = link.to;
        if (closed[to] === gen) continue;
        const n = nodes[to];
        const wall = n.open < 7 ? (8 - n.open) * 0.06 : 0;
        const cost = g[id] + link.cost * (1 + wall + (extraCost ? extraCost(n) : 0));
        if (mark[to] === gen && cost >= g[to]) continue;
        mark[to] = gen;
        g[to] = cost;
        came[to] = id;
        f[to] = cost + Math.hypot(n.x - goal.x, n.y - goal.y, n.z - goal.z) * (this.big ? 1.25 : 1);
        push(to);
      }
    }
    return null;
  }

  smooth(path) {
    if (path.length <= 2) return path;
    const out = [path[0]];
    let i = 0;
    while (i < path.length - 1) {
      let j = i + 1;
      for (let k = Math.min(path.length - 1, i + 14); k > i + 1; k--) {
        if (this.straight(path[i], path[k])) {
          j = k;
          break;
        }
      }
      out.push(path[j]);
      i = j;
    }
    return out;
  }

  // Flat, unobstructed walk between two nodes (no drops, no cutting corners).
  straight(a, b) {
    // On hills the line may climb; on built levels it must stay level.
    const slack = this.world.terrain ? 0.16 : 0.05;
    if (!this.world.terrain && Math.abs(a.y - b.y) > 0.05) return false;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(len / 0.25));
    const px = (-dz / len) * 0.12;
    const pz = (dx / len) * 0.12;
    for (let i = 1; i <= n; i++) {
      const x = a.x + (dx * i) / n;
      const z = a.z + (dz * i) / n;
      const y = a.y + ((b.y - a.y) * i) / n;
      for (const s of [-1, 1]) {
        const ground = this.world.supportHeight(x + px * s, z + pz * s, y + STEP);
        if (Math.abs(ground - y) > slack) return false;
        if (!this.clear(x + px * s, ground, z + pz * s)) return false;
      }
    }
    return true;
  }

  randomNode(rng) {
    return this.nodes[rng.int(this.nodes.length)];
  }

  // Nodes within [minR, maxR] of a point, sampled up to `count` times.
  sampleAround(p, minR, maxR, count, rng) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const r = rng.range(minR, maxR);
      const n = this.nearest({ x: p.x + Math.cos(a) * r, y: p.y, z: p.z + Math.sin(a) * r }, 2);
      if (n) out.push(n);
    }
    return out;
  }
}
