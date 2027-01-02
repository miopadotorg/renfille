// Detailed shapes for the level's crates, containers, barrels, pots, tanks and
// trees. Everything stays inside the box the simulation collides with.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// The same darkening towards the floor that the plain level boxes have.
const shade = (y, up) => (up ? 1 : y < 0.05 ? 0.58 : Math.min(1, 0.86 + y * 0.06));

// Where shapes are put together before they are copied out at the right size. One
// is built at a time, so they can all share it.
let room = 0;
let pos;
let nor;
let uvs;
let col;
function grow(vertices) {
  if (vertices <= room) return;
  room = Math.max(vertices, room * 2, 4096);
  const bigger = (old, size) => {
    const next = new Float32Array(room * size);
    if (old) next.set(old);
    return next;
  };
  pos = bigger(pos, 3);
  nor = bigger(nor, 3);
  uvs = bigger(uvs, 2);
  col = bigger(col, 3);
}

// Collects triangles with flat normals, texture coordinates and shading.
class Builder {
  count = 0;

  point(x, y, z, nx, ny, nz, u, v, tint) {
    const i = this.count++;
    const a = i * 3;
    pos[a] = x;
    pos[a + 1] = y;
    pos[a + 2] = z;
    nor[a] = nx;
    nor[a + 1] = ny;
    nor[a + 2] = nz;
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
    col[a] = col[a + 1] = col[a + 2] = shade(y, ny > 0.9) * tint;
  }

  tri(a, b, c, ua, ub, uc, tint = 1) {
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    grow(this.count + 3);
    this.point(a.x, a.y, a.z, nx, ny, nz, ua[0], ua[1], tint);
    this.point(b.x, b.y, b.z, nx, ny, nz, ub[0], ub[1], tint);
    this.point(c.x, c.y, c.z, nx, ny, nz, uc[0], uc[1], tint);
  }

  // Corners run counter-clockwise seen from outside.
  quad(a, b, c, d, uvs, tint) {
    this.tri(a, b, c, uvs[0], uvs[1], uvs[2], tint);
    this.tri(a, c, d, uvs[0], uvs[2], uvs[3], tint);
  }

  // A quad textured by where it is in the world, like the walls around it.
  face(a, b, c, d, scale, tint) {
    const n = V().subVectors(b, a).cross(V().subVectors(d, a));
    const [u, v] = Math.abs(n.y) > Math.max(Math.abs(n.x), Math.abs(n.z)) ? ['x', 'z'] : Math.abs(n.x) > Math.abs(n.z) ? ['z', 'y'] : ['x', 'y'];
    this.quad(a, b, c, d, [a, b, c, d].map((p) => [p[u] / scale, p[v] / scale]), tint);
  }

  // A block, optionally without the side that is never seen.
  block(x0, y0, z0, x1, y1, z1, scale, tint) {
    const p = (x, y, z) => V(x, y, z);
    this.face(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), scale, tint);
    this.face(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), scale, tint);
    this.face(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), scale, tint);
    this.face(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), scale, tint);
    this.face(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), scale, tint);
    this.face(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), scale, tint);
  }

  add(geometry, tint = 1) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const t = g.attributes.uv.array;
    const { count } = g.attributes.position;
    grow(this.count + count);
    for (let i = 0; i < count; i++) {
      const a = i * 3;
      this.point(p[a], p[a + 1], p[a + 2], n[a], n[a + 1], n[a + 2], t[i * 2], t[i * 2 + 1], tint);
    }
    geometry.dispose();
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, this.count * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor.slice(0, this.count * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs.slice(0, this.count * 2), 2));
    g.setAttribute('color', new THREE.BufferAttribute(col.slice(0, this.count * 3), 3));
    return g;
  }
}

// The six sides of a box as origin, across, up and outward.
function sides(b) {
  const { x0, y0, z0, x1, y1, z1 } = b;
  const w = x1 - x0;
  const h = y1 - y0;
  const d = z1 - z0;
  return [
    { o: V(x1, y0, z1), u: V(0, 0, -d), v: V(0, h, 0), n: V(1, 0, 0) },
    { o: V(x0, y0, z0), u: V(0, 0, d), v: V(0, h, 0), n: V(-1, 0, 0) },
    { o: V(x0, y1, z1), u: V(w, 0, 0), v: V(0, 0, -d), n: V(0, 1, 0) },
    { o: V(x0, y0, z1), u: V(w, 0, 0), v: V(0, h, 0), n: V(0, 0, 1) },
    { o: V(x1, y0, z0), u: V(-w, 0, 0), v: V(0, h, 0), n: V(0, 0, -1) },
  ];
}

const at = (f, u, v, depth = 0) => f.o.clone().addScaledVector(f.u, u).addScaledVector(f.v, v).addScaledVector(f.n, -depth);

// Boards raised over the frame and brace painted on the crate texture.
function crate(b) {
  const out = new Builder();
  const deep = Math.min(0.028, (b.x1 - b.x0) * 0.03);
  const e = 0.1;
  const boards = [
    [[0, 0], [1, 0], [1 - e, e], [e, e]],
    [[1, 0], [1, 1], [1 - e, 1 - e], [1 - e, e]],
    [[1, 1], [0, 1], [e, 1 - e], [1 - e, 1 - e]],
    [[0, 1], [0, 0], [e, e], [e, 1 - e]],
    [[e, e], [0.2, e], [1 - e, 0.8], [1 - e, 1 - e], [0.8, 1 - e], [e, 0.2]],
  ];
  for (const f of sides(b)) {
    // The panel sits back behind the boards.
    out.quad(at(f, e, e, deep), at(f, 1 - e, e, deep), at(f, 1 - e, 1 - e, deep), at(f, e, 1 - e, deep), [[e, e], [1 - e, e], [1 - e, 1 - e], [e, 1 - e]]);
    for (const board of boards) {
      const front = board.map(([u, v]) => at(f, u, v));
      for (let i = 1; i < board.length - 1; i++) out.tri(front[0], front[i], front[i + 1], board[0], board[i], board[i + 1]);
      for (let i = 0; i < board.length; i++) {
        const j = (i + 1) % board.length;
        out.quad(front[i], at(f, ...board[i], deep), at(f, ...board[j], deep), front[j], [board[i], board[i], board[j], board[j]], 0.75);
      }
    }
    // Nail heads at the joints.
    for (const [u, v] of [[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95], [0.5, 0.05], [0.5, 0.95], [0.05, 0.5], [0.95, 0.5]]) {
      const p = at(f, u, v);
      const r = 0.014;
      const across = f.u.clone().normalize().multiplyScalar(r);
      const up = f.v.clone().normalize().multiplyScalar(r);
      const tip = p.clone().addScaledVector(f.n, 0.007);
      const ring = [p.clone().add(across), p.clone().add(up), p.clone().sub(across), p.clone().sub(up)];
      for (let i = 0; i < 4; i++) out.tri(ring[i], ring[(i + 1) % 4], tip, [u, v], [u, v], [u, v], 0.35);
    }
  }
  return out.build();
}

// A shipping container: corrugated walls, corner posts, rails and door gear.
function container(b, scale) {
  const out = new Builder();
  const { x0, y0, z0, x1, y1, z1 } = b;
  const long = x1 - x0 >= z1 - z0 ? 'x' : 'z';
  const post = 0.11;
  const foot = 0.14;
  const head = 0.1;
  const depth = 0.055;
  const walls = sides(b).filter((f) => f.n.y === 0);
  for (const f of walls) {
    const width = f.u.length();
    const height = y1 - y0;
    const u0 = post / width;
    const u1 = 1 - u0;
    const v0 = foot / height;
    const v1 = 1 - head / height;
    const door = (long === 'x' ? f.n.x : f.n.z) > 0;
    const steps = [];
    if (door) {
      // Two flat leaves with a seam between them.
      for (const [u, d] of [[u0, 0.03], [0.495, 0.03], [0.498, 0.05], [0.502, 0.05], [0.505, 0.03], [u1, 0.03]]) steps.push([u, d]);
    } else {
      const ribs = Math.max(3, Math.round((width - post * 2) / 0.28));
      for (let i = 0; i < ribs; i++) {
        for (const [t, d] of [[0, depth], [0.18, depth], [0.34, 0.008], [0.66, 0.008], [0.82, depth]]) steps.push([u0 + ((i + t) / ribs) * (u1 - u0), d]);
      }
      steps.push([u1, depth]);
    }
    for (let i = 0; i < steps.length - 1; i++) {
      const [a, da] = steps[i];
      const [c, dc] = steps[i + 1];
      out.face(at(f, a, v0, da), at(f, c, v0, dc), at(f, c, v1, dc), at(f, a, v1, da), scale);
      // Close the gaps the ribs leave under and over the rails.
      out.face(at(f, a, v0), at(f, c, v0), at(f, c, v0, dc), at(f, a, v0, da), scale, 0.7);
      out.face(at(f, a, v1, da), at(f, c, v1, dc), at(f, c, v1), at(f, a, v1), scale, 0.7);
    }
    // Bottom and top rails.
    for (const [a, c] of [[0, v0], [v1, 1]]) {
      out.face(at(f, u0, a), at(f, u1, a), at(f, u1, c), at(f, u0, c), scale, 0.82);
    }
    // Corner posts with their inner faces.
    for (const [a, c] of [[0, u0], [u1, 1]]) {
      out.face(at(f, a, 0), at(f, c, 0), at(f, c, 1), at(f, a, 1), scale, 0.82);
    }
    out.face(at(f, u0, v0), at(f, u0, v0, depth), at(f, u0, v1, depth), at(f, u0, v1), scale, 0.7);
    out.face(at(f, u1, v0, depth), at(f, u1, v0), at(f, u1, v1), at(f, u1, v1, depth), scale, 0.7);
    if (door) {
      const yaw = Math.atan2(f.n.x, f.n.z);
      const put = (geo, u, v, d, tint) => {
        geo.rotateY(yaw);
        const p = at(f, u, v, d);
        geo.translate(p.x, p.y, p.z);
        out.add(geo, tint);
      };
      // Locking rods, their keepers, the handles and the hinges.
      for (const u of [0.18, 0.38, 0.62, 0.82]) {
        put(new THREE.CylinderGeometry(0.018, 0.018, height * (v1 - v0) + 0.04, 12), u, (v0 + v1) / 2, 0.018, 0.55);
        for (const v of [v0 + 0.03, 0.5, v1 - 0.03]) put(new THREE.BoxGeometry(0.075, 0.045, 0.035), u, v, 0.018, 0.65);
        put(new THREE.BoxGeometry(0.2, 0.028, 0.02), u + (u < 0.5 ? 0.045 : -0.045), 0.4, 0.01, 0.4);
      }
      for (const u of [u0 + 0.015, u1 - 0.015]) for (const v of [0.18, 0.39, 0.61, 0.82]) put(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 10), u, v, 0.012, 0.6);
    }
  }
  // Roof sunk a little inside its frame.
  const roof = y1 - 0.025;
  out.face(V(x0, roof, z1), V(x1, roof, z1), V(x1, roof, z0), V(x0, roof, z0), scale);
  const rim = 0.07;
  out.block(x0, roof, z0, x1, y1, z0 + rim, scale, 0.82);
  out.block(x0, roof, z1 - rim, x1, y1, z1, scale, 0.82);
  out.block(x0, roof, z0 + rim, x0 + rim, y1, z1 - rim, scale, 0.82);
  out.block(x1 - rim, roof, z0 + rim, x1, y1, z1 - rim, scale, 0.82);
  // Corner castings with their slots.
  const c = 0.15;
  const o = 0.012;
  for (const x of [x0 - o, x1 - c + o]) {
    for (const z of [z0 - o, z1 - c + o]) {
      for (const y of [y0, y1 - 0.11]) {
        out.block(x, y, z, x + c, y + 0.115, z + c, scale, 0.6);
        out.block(x + 0.045, y + 0.035, z - 0.002, x + c - 0.045, y + 0.08, z + c + 0.002, scale, 0.15);
        out.block(x - 0.002, y + 0.035, z + 0.045, x + c + 0.002, y + 0.08, z + c - 0.045, scale, 0.15);
      }
    }
  }
  return out.build();
}

// A surface of revolution with world-sized texture repeats.
function turned(b, profile, scale, segments = 48) {
  const r = Math.min(b.x1 - b.x0, b.z1 - b.z0) / 2;
  const h = b.y1 - b.y0;
  const g = new THREE.LatheGeometry(profile.map(([pr, py]) => new THREE.Vector2(pr * r, py * h)), segments).toNonIndexed();
  const uv = g.attributes.uv;
  const around = Math.max(1, Math.round((Math.PI * 2 * r) / scale));
  const p = g.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * around, p.getY(i) / scale);
  g.translate((b.x0 + b.x1) / 2, b.y0, (b.z0 + b.z1) / 2);
  return g;
}

function barrel(b, scale) {
  const out = new Builder();
  // Each step is repeated where the edge should stay sharp.
  const profile = [
    [0.001, 0], [0.94, 0], [0.94, 0], [1, 0.015], [1, 0.05], [0.945, 0.065], [0.945, 0.3], [0.945, 0.3], [1, 0.32], [1, 0.355], [0.945, 0.375],
    [0.945, 0.625], [0.945, 0.625], [1, 0.645], [1, 0.68], [0.945, 0.7], [0.945, 0.935], [1, 0.95], [1, 1], [1, 1], [0.92, 1], [0.92, 1],
    [0.9, 0.965], [0.9, 0.965], [0.001, 0.965],
  ];
  out.add(turned(b, profile, scale));
  const r = (b.x1 - b.x0) / 2;
  for (const [dx, dz, size] of [[0.5, 0.1, 0.1], [-0.35, -0.3, 0.06]]) {
    const cap = new THREE.CylinderGeometry(r * size, r * size, 0.024, 20);
    cap.translate((b.x0 + b.x1) / 2 + dx * r, b.y1 - 0.028, (b.z0 + b.z1) / 2 + dz * r);
    out.add(cap, 0.5);
  }
  return out.build();
}

// A clay jar: foot, belly, neck and rolled lip.
function pot(b, scale) {
  const out = new Builder();
  const profile = [[0.001, 0], [0.6, 0]];
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    profile.push([0.6 + Math.sin(t * Math.PI * 0.86) * 0.4 + Math.sin(t * 30) * 0.004, t * 0.82]);
  }
  profile.push([0.56, 0.87], [0.55, 0.92], [0.66, 0.955], [0.72, 0.98], [0.66, 1], [0.52, 0.99], [0.46, 0.94]);
  out.add(turned(b, profile, scale));
  out.add(turned(b, [[0.46, 0.94], [0.42, 0.86], [0.001, 0.85]], scale), 0.2);
  return out.build();
}

// A storage tank with weld bands, a domed lid and a ladder.
function tank(b, scale) {
  const out = new Builder();
  const profile = [[0.985, 0], [0.985, 0]];
  for (const y of [0.04, 0.31, 0.6, 0.9]) profile.push([0.985, y - 0.02], [1, y - 0.012], [1, y + 0.012], [0.985, y + 0.02]);
  profile.push([0.985, 0.94], [1, 0.95], [1, 0.97], [0.97, 0.975]);
  for (let i = 1; i <= 8; i++) {
    const a = (i / 8) * (Math.PI / 2);
    profile.push([Math.max(0.001, 0.97 * Math.cos(a)), 0.975 + Math.sin(a) * 0.025]);
  }
  out.add(turned(b, profile, scale, 72));
  const r = (b.x1 - b.x0) / 2;
  const cx = (b.x0 + b.x1) / 2;
  const cz = (b.z0 + b.z1) / 2;
  const h = b.y1 - b.y0;
  // The ladder faces the middle of the map.
  const toward = Math.atan2(-cx, -cz);
  const rung = (geo, side, y, out_) => {
    geo.rotateY(toward);
    geo.translate(cx + Math.sin(toward) * out_ + Math.cos(toward) * side, y, cz + Math.cos(toward) * out_ - Math.sin(toward) * side);
    out.add(geo, 0.45);
  };
  for (const side of [-0.2, 0.2]) rung(new THREE.CylinderGeometry(0.022, 0.022, h, 10), side, b.y0 + h / 2, r + 0.03);
  for (let y = 0.25; y < h - 0.1; y += 0.28) rung(new THREE.BoxGeometry(0.4, 0.025, 0.025), 0, b.y0 + y, r + 0.03);
  return out.build();
}

// A copy of a shape that looks the same wherever it stands. One is made for each
// size, and stretched by a few per cent where a slope makes the box taller.
function copied(name, b, scale, make) {
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const d = b.z1 - b.z0;
  const tall = Math.abs(h * 20 - Math.round(h * 20)) < 1e-6 ? h : Math.round(h / 0.3) * 0.3;
  // The darkening near the floor fades out a couple of metres up.
  const lift = b.y0 < 0.05 ? 0 : Math.min(2.4, Math.ceil(b.y0 / 0.8) * 0.8);
  const shape = cached(`${name}${[w, tall, d, lift, scale].map((v) => v.toFixed(2))}`, () => make({
    x0: -w / 2, x1: w / 2, y0: lift, y1: lift + tall, z0: -d / 2, z1: d / 2,
  }, scale));
  const g = shape.clone();
  const p = g.attributes.position.array;
  const x = (b.x0 + b.x1) / 2;
  const z = (b.z0 + b.z1) / 2;
  const stretch = h / tall;
  for (let i = 0; i < p.length; i += 3) {
    p[i] += x;
    p[i + 1] = b.y0 + (p[i + 1] - lift) * stretch;
    p[i + 2] += z;
  }
  return g;
}

// The detailed shape for a level box, or null if it is just a box.
export function propGeometry(b, info) {
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const d = b.z1 - b.z0;
  if (b.shape === 'cylinder') {
    if (b.mat === 'tank') return tank(b, info.scale);
    if (b.mat === 'barrel') return copied('barrel', b, info.scale, barrel);
    if (b.mat === 'clay' && w < 1.2) return pot(b, info.scale);
    return null;
  }
  if (b.mat.startsWith('container')) return copied('container', b, info.scale, container);
  if ((b.mat === 'wood' || b.mat === 'crateMetal') && info.fit) {
    const cubic = Math.min(w, h, d) > 0.6 && Math.max(w, h, d) < 1.7 && Math.max(w, h, d) / Math.min(w, h, d) < 1.4;
    return cubic ? crate(b) : null;
  }
  return null;
}

// ---- trees ----

const cache = new Map();
const cached = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

// One skirt of drooping boughs.
export function boughs(radius, height, seed) {
  return cached(`bough${radius},${height},${seed}`, () => {
    const out = new Builder();
    const n = 26;
    const rim = [];
    for (let i = 0; i < n; i++) {
      const a = ((i + seed * 0.37) / n) * Math.PI * 2;
      const tip = i % 2 === 0;
      const jitter = 0.9 + Math.abs(Math.sin(i * 12.9 + seed * 7.1)) * 0.2;
      const r = radius * (tip ? 1 : 0.62) * jitter;
      rim.push(V(Math.cos(a) * r, tip ? 0 : height * 0.2, Math.sin(a) * r));
    }
    const apex = V(0, height, 0);
    const under = V(0, height * 0.32, 0);
    for (let i = 0; i < n; i++) {
      const a = rim[i];
      const c = rim[(i + 1) % n];
      const mid = a.clone().add(c).multiplyScalar(0.26).setY(height * 0.5);
      out.tri(a, mid, c, [0, 0], [0.5, 0.5], [1, 0]);
      out.tri(a, apex, mid, [0, 0], [0.5, 1], [0.5, 0.5]);
      out.tri(mid, apex, c, [0.5, 0.5], [0.5, 1], [1, 0]);
      out.tri(c, under, a, [1, 0], [0.5, 0.5], [0, 0], 0.5);
    }
    return out.build();
  });
}

// A palm frond: an arching stem with leaflets down both sides, along +X.
export function frond() {
  return cached('frond', () => {
    const out = new Builder();
    const spine = (t) => V(t * 3, 0.55 * Math.sin(t * Math.PI * 0.8) - t * t * 0.85, 0);
    const n = 20;
    for (let i = 0; i < n; i++) {
      const a = spine(i / n);
      const c = spine((i + 1) / n);
      const len = 0.72 * Math.sin(((i + 1.5) / (n + 2)) * Math.PI) + 0.08;
      for (const side of [-1, 1]) {
        const tip = a.clone().add(V(len * 0.55, -len * 0.38, side * len * 0.82));
        const order = side > 0 ? [a, tip, c] : [a, c, tip];
        out.tri(...order, [0, 0], [1, 0.5], [0, 1]);
        // The underside, so the leaf shows from the ground.
        out.tri(order[0], order[2], order[1], [0, 0], [0, 1], [1, 0.5], 0.7);
      }
      const w = 0.035 * (1 - i / n) + 0.008;
      out.quad(a.clone().add(V(0, 0, w)), c.clone().add(V(0, 0, w)), c.clone().add(V(0, 0, -w)), a.clone().add(V(0, 0, -w)), [[0, 0], [1, 0], [1, 1], [0, 1]], 1.3);
    }
    return out.build();
  });
}
