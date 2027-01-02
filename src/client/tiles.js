// Cuts large level meshes into map tiles, so that three.js can skip the ones
// behind you or off to the side. The tiles share the original vertex buffers.
import * as THREE from 'three';

export function tileMesh(mesh, size = 18, reach = 3, minTriangles = 3000) {
  const geo = mesh.geometry;
  const position = geo.attributes.position;
  const index = geo.index?.array;
  const corners = index ? index.length : position.count;
  if (corners < minTriangles * 3) return [mesh];

  const cells = new Map();
  for (let i = 0; i < corners; i += 3) {
    const a = index ? index[i] : i;
    const b = index ? index[i + 1] : i + 1;
    const c = index ? index[i + 2] : i + 2;
    const x = (position.getX(a) + position.getX(b) + position.getX(c)) / 3;
    const z = (position.getZ(a) + position.getZ(b) + position.getZ(c)) / 3;
    // Scenery far beyond the arena shares the outermost tiles.
    const key = `${Math.max(-reach, Math.min(reach - 1, Math.floor(x / size)))},${Math.max(-reach, Math.min(reach - 1, Math.floor(z / size)))}`;
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(a, b, c);
  }
  if (cells.size < 2) return [mesh];

  const point = new THREE.Vector3();
  return [...cells.values()].map((list) => {
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geo.attributes)) part.setAttribute(name, attribute);
    part.setIndex(new THREE.BufferAttribute(new Uint32Array(list), 1));
    // The default bounds would take in every shared vertex, so set them here.
    part.boundingBox = new THREE.Box3();
    for (const i of list) part.boundingBox.expandByPoint(point.fromBufferAttribute(position, i));
    part.boundingSphere = part.boundingBox.getBoundingSphere(new THREE.Sphere());
    const out = new THREE.Mesh(part, mesh.material);
    out.castShadow = mesh.castShadow;
    out.receiveShadow = mesh.receiveShadow;
    out.renderOrder = mesh.renderOrder;
    return out;
  });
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
