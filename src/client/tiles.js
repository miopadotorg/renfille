// Cuts large level meshes into map tiles, so that three.js can skip the ones
// behind you or off to the side. The tiles share the original vertex buffers.
import * as THREE from 'three';

export function tileMesh(mesh, size = 18, reach = 3, minTriangles = 3000) {
  const geo = mesh.geometry;
  const position = geo.attributes.position;
  const index = geo.index?.array;
  const corners = index ? index.length : position.count;
  if (corners < minTriangles * 3) return [mesh];

  // Sort the triangles by tile: find each one's tile, count them, then deal
  // them out. Done on the bare arrays, as a big map has a million corners.
  const p = position.array;
  const across = reach * 2;
  const tile = (v) => Math.max(0, Math.min(across - 1, Math.floor(v / (size * 3)) + reach));
  const where = new Uint16Array(corners / 3);
  const starts = new Uint32Array(across * across + 1);
  for (let i = 0, t = 0; i < corners; i += 3, t++) {
    const a = (index ? index[i] : i) * 3;
    const b = (index ? index[i + 1] : i + 1) * 3;
    const c = (index ? index[i + 2] : i + 2) * 3;
    // Scenery far beyond the arena shares the outermost tiles.
    const k = tile(p[a + 2] + p[b + 2] + p[c + 2]) * across + tile(p[a] + p[b] + p[c]);
    where[t] = k;
    starts[k + 1] += 3;
  }
  let used = 0;
  for (let k = 0; k < starts.length - 1; k++) {
    if (starts[k + 1]) used++;
    starts[k + 1] += starts[k];
  }
  if (used < 2) return [mesh];
  const list = new Uint32Array(corners);
  const next = starts.slice();
  for (let i = 0, t = 0; i < corners; i += 3, t++) {
    const at = next[where[t]];
    next[where[t]] = at + 3;
    list[at] = index ? index[i] : i;
    list[at + 1] = index ? index[i + 1] : i + 1;
    list[at + 2] = index ? index[i + 2] : i + 2;
  }

  const out = [];
  for (let k = 0; k < starts.length - 1; k++) {
    if (starts[k] === starts[k + 1]) continue;
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geo.attributes)) part.setAttribute(name, attribute);
    const mine = list.subarray(starts[k], starts[k + 1]);
    part.setIndex(new THREE.BufferAttribute(mine, 1));
    // The default bounds would take in every shared vertex, so set them here.
    part.boundingBox = boundsOf(p, mine);
    part.boundingSphere = part.boundingBox.getBoundingSphere(new THREE.Sphere());
    const piece = new THREE.Mesh(part, mesh.material);
    piece.castShadow = mesh.castShadow;
    piece.receiveShadow = mesh.receiveShadow;
    piece.renderOrder = mesh.renderOrder;
    out.push(piece);
  }
  return out;
}

function boundsOf(p, corners) {
  let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i] * 3;
    const x = p[a];
    const y = p[a + 1];
    const z = p[a + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  return new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
}

// Tiles the static meshes directly under a group.
export function tileGroup(group, size, reach) {
  for (const child of [...group.children]) {
    const still = child.position.lengthSq() === 0 && child.rotation.x === 0 && child.rotation.y === 0 && child.rotation.z === 0 && child.scale.x === 1;
    if (!child.isMesh || child.userData.keep || child.children.length || !still || Array.isArray(child.material)) continue;
    const parts = tileMesh(child, size, reach);
    if (parts.length < 2) continue;
    group.remove(child);
    group.add(...parts);
  }
  return group;
}
