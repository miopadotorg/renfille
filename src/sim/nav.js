// Multi-level navigation grid built from the level boxes, with A* and path
// smoothing. A node is a spot where a soldier can stand.

export const NAV_CELL = 0.7;
const RADIUS = 0.36;
const STEP = 0.46;
const HEIGHT = 1.8;
const MAX_DROP = 3.6;
const DIRS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];
const NONE = [];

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

  // Calls fn with each box that has the point (x, z) in its footprint.
  under(x, z, fn) {
    this.world.forOverlaps(x - 0.01, -1, z - 0.01, x + 0.01, 30, z + 0.01, fn);
  }

  // The highest surface at a node's point that is not above maxY.
  surface(x, z, maxY) {
    let best = this.world.groundAt(x, z);
    this.under(x, z, (b) => {
      if (b.y1 <= maxY && b.y1 > best) best = b.y1;
      return false;
    });
    return best;
  }

  // Marks the cells near enough to a box for it to matter to a soldier standing
  // there or stepping to a neighbour. Everywhere else is open ground.
  nearBoxes() {
    const { halfW, halfD, boxes } = this.world;
    const { cell, cols, rows } = this;
    const near = new Uint8Array(cols * rows);
    const reach = cell + RADIUS + 0.01;
    const index = (v, half) => (v + half) / cell - 0.5;
    for (const b of boxes) {
      const c0 = Math.max(0, Math.ceil(index(b.x0 - reach, halfW)));
      const c1 = Math.min(cols - 1, Math.floor(index(b.x1 + reach, halfW)));
      const r0 = Math.max(0, Math.ceil(index(b.z0 - reach, halfD)));
      const r1 = Math.min(rows - 1, Math.floor(index(b.z1 + reach, halfD)));
      for (let r = r0; r <= r1; r++) near.fill(1, r * cols + c0, r * cols + c1 + 1);
    }
    return near;
  }

  // Links live in flat arrays: node i owns entries linkAt[i] to linkAt[i + 1].
  // A big map has some 400,000 of them, too many for an object each.
  build() {
    const w = this.world;
    const { cols, rows } = this;
    const near = this.nearBoxes();
    for (let iz = 0; iz < rows; iz++) {
      for (let ix = 0; ix < cols; ix++) {
        const x = this.cellX(ix);
        const z = this.cellZ(iz);
        const base = w.groundAt(x, z);
        const spot = iz * cols + ix;
        const heights = [base];
        if (near[spot]) {
          this.under(x, z, (b) => {
            if (!b.noStand && b.y1 > base + 0.01 && b.y1 < base + 9) heights.push(b.y1);
            return false;
          });
          if (heights.length > 1) heights.sort((a, b) => a - b);
        }
        let list = NONE;
        let last = -10;
        for (const y of heights) {
          if (y - last < 0.05) continue;
          // The point itself must not be buried inside a box.
          if (near[spot] && w.overlaps(x - 0.01, y + 0.02, z - 0.01, x + 0.01, y + STEP, z + 0.01)) continue;
          if (!this.clear(x, y, z)) continue;
          last = y;
          const node = { id: this.nodes.length, ix, iz, x, y, z, open: 0 };
          this.nodes.push(node);
          if (list === NONE) list = [node];
          else list.push(node);
        }
        this.cells[spot] = list;
      }
    }
    const { nodes, cells } = this;
    const level = (list, y) => {
      for (let i = 0; i < list.length; i++) if (Math.abs(list[i].y - y) < 0.6) return true;
      return false;
    };
    const at = new Uint32Array(nodes.length + 1);
    let to = new Uint32Array(nodes.length * 9);
    let cost = new Float32Array(nodes.length * 9);
    let count = 0;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      at[i] = count;
      const open = !near[a.iz * cols + a.ix];
      for (let k = 0; k < 8; k++) {
        const dx = DIRS[k][0];
        const dz = DIRS[k][1];
        const jx = a.ix + dx;
        const jz = a.iz + dz;
        if (jx < 0 || jz < 0 || jx >= cols || jz >= rows) continue;
        const spot = jz * cols + jx;
        const list = cells[spot];
        for (let j = 0; j < list.length; j++) {
          const b = list[j];
          const kind = open && !near[spot] ? 'walk' : this.walkKind(a, b);
          if (!kind) continue;
          // No diagonal corner cutting.
          if (dx && dz && (!level(cells[a.iz * cols + jx], a.y) || !level(cells[jz * cols + a.ix], a.y))) continue;
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          if (count === to.length) {
            const more = new Uint32Array(count * 2);
            more.set(to);
            to = more;
            const costs = new Float32Array(count * 2);
            costs.set(cost);
            cost = costs;
          }
          to[count] = b.id;
          cost[count++] = len + (kind === 'drop' ? 1.5 : Math.abs(b.y - a.y) * 0.5);
          if (kind === 'walk' && Math.abs(b.y - a.y) < 0.6) a.open++;
        }
      }
    }
    at[nodes.length] = count;
    this.linkAt = at;
    this.linkTo = to;
    this.linkCost = cost;
  }

  bare(n) {
    return Math.abs(n.y - this.world.groundAt(n.x, n.z)) < 0.01;
  }

  // 'walk', 'drop' or null for a straight move from node a to node b.
  walkKind(a, b) {
    const dy = b.y - a.y;
    if (dy < -MAX_DROP) return null;
    // Open ground needs no step-by-step check.
    if (this.bare(a) && this.bare(b) && !this.world.overlaps(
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
      // The end point is looked up just as it was when the node was placed, or
      // one right on the edge of a stair could come out a step too low.
      const ground = i === n ? this.surface(b.x, b.z, y + STEP) : this.world.supportHeight(x, z, y + STEP);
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
    const { nodes, linkAt, linkTo, linkCost } = this;
    const total = nodes.length;
    const links = linkAt[total];
    // The same links, listed by where they lead.
    const backAt = new Uint32Array(total + 1);
    const back = new Uint32Array(links);
    for (let k = 0; k < links; k++) backAt[linkTo[k] + 1]++;
    for (let i = 0; i < total; i++) backAt[i + 1] += backAt[i];
    const fill = backAt.slice();
    for (let i = 0; i < total; i++) for (let k = linkAt[i]; k < linkAt[i + 1]; k++) back[fill[linkTo[k]]++] = i;

    const queue = new Uint32Array(total);
    const flood = (start, at, to, seen, mark) => {
      queue[0] = start;
      seen[start] = mark;
      let size = 1;
      for (let q = 0; q < size; q++) {
        const id = queue[q];
        for (let k = at[id]; k < at[id + 1]; k++) {
          const next = to[k];
          if (seen[next] === mark) continue;
          seen[next] = mark;
          queue[size++] = next;
        }
      }
      return size;
    };
    const ahead = new Uint32Array(total);
    const behind = new Uint32Array(total);
    // Which connected area each node is in, by the node it was found from.
    const area = new Uint32Array(total);
    let best = 0;
    let bestCount = 0;
    for (let s = 0; s < total; s++) {
      if (area[s] || nodes[s].y > this.world.groundAt(nodes[s].x, nodes[s].z) + 0.01) continue;
      flood(s, backAt, back, behind, s + 1);
      const size = flood(s, linkAt, linkTo, ahead, s + 1);
      let count = 0;
      for (let q = 0; q < size; q++) {
        if (behind[queue[q]] !== s + 1) continue;
        area[queue[q]] = s + 1;
        count++;
      }
      if (count > bestCount) {
        bestCount = count;
        best = s + 1;
      }
      if (bestCount > total / 2) break;
    }

    const remap = new Int32Array(total).fill(-1);
    const kept = [];
    for (let i = 0; i < total; i++) {
      if (!best || area[i] !== best) continue;
      remap[i] = kept.length;
      kept.push(nodes[i]);
    }
    const at = new Uint32Array(kept.length + 1);
    let count = 0;
    for (let i = 0; i < total; i++) {
      if (remap[i] < 0) continue;
      for (let k = linkAt[i]; k < linkAt[i + 1]; k++) {
        const to = remap[linkTo[k]];
        if (to < 0) continue;
        // Links only ever move towards the front, so this can be done in place.
        linkTo[count] = to;
        linkCost[count++] = linkCost[k];
      }
      at[remap[i] + 1] = count;
    }
    this.linkAt = at;
    this.linkTo = linkTo.slice(0, count);
    this.linkCost = linkCost.slice(0, count);
    for (let i = 0; i < kept.length; i++) kept[i].id = i;
    for (let i = 0; i < this.cells.length; i++) {
      const list = this.cells[i];
      if (list.length && !list.every((n) => kept[n.id] === n)) this.cells[i] = list.filter((n) => kept[n.id] === n);
    }
    this.nodes = kept;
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
    const { nodes, linkAt, linkTo, linkCost, g, f, came, mark, closed } = this;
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
      for (let k = linkAt[id]; k < linkAt[id + 1]; k++) {
        const to = linkTo[k];
        if (closed[to] === gen) continue;
        const n = nodes[to];
        const wall = n.open < 7 ? (8 - n.open) * 0.06 : 0;
        const cost = g[id] + linkCost[k] * (1 + wall + (extraCost ? extraCost(n) : 0));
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
    // Two points one above the other (a floor and the roof over it) are not a
    // walk, and have no direction to step along.
    if (len < 0.01) return false;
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
