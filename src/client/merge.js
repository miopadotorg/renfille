// Collapses the meshes under each node into one mesh per material, which cuts
// draw calls without changing how anything looks or animates.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function prepare(mesh) {
  mesh.updateMatrix();
  let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && !(name === 'color' && mesh.material.vertexColors)) g.deleteAttribute(name);
  }
  g.clearGroups();
  g.applyMatrix4(mesh.matrix);
  return g;
}

export function mergeByMaterial(node, { recursive = true } = {}) {
  const buckets = new Map();
  for (const child of [...node.children]) {
    if (child.isMesh && !child.children.length && !child.userData.keep && !Array.isArray(child.material)) {
      const key = `${child.material.uuid}|${child.castShadow}|${child.receiveShadow}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(child);
    } else if (recursive && child.children.length) {
      mergeByMaterial(child);
    }
  }
  for (const meshes of buckets.values()) {
    if (meshes.length < 2) continue;
    const parts = meshes.map(prepare);
    const merged = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    if (!merged) continue;
    const out = new THREE.Mesh(merged, meshes[0].material);
    out.castShadow = meshes[0].castShadow;
    out.receiveShadow = meshes[0].receiveShadow;
    meshes.forEach((m) => node.remove(m));
    node.add(out);
  }
  return node;
}
