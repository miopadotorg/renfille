// Collapses the meshes under each node into one mesh per material, which cuts
// draw calls without changing how anything looks or animates.
import * as THREE from 'three';

const KEPT = ['position', 'normal', 'uv', 'color'];

// Writes every mesh straight into one set of arrays, moved into place as it
// goes. A wood is thousands of parts, so nothing is copied on the way. Returns
// null if the parts do not all carry the same attributes.
function combine(meshes) {
  const colored = meshes[0].material.vertexColors;
  const names = KEPT.filter((name) => (name !== 'color' || colored) && meshes[0].geometry.attributes[name]);
  let count = 0;
  for (const { geometry } of meshes) {
    for (const name of KEPT) {
      if (name === 'color' && !colored) continue;
      const attribute = geometry.attributes[name];
      if (!attribute !== !names.includes(name)) return null;
      if (attribute && (attribute.itemSize !== meshes[0].geometry.attributes[name].itemSize || attribute.normalized || attribute.isInterleavedBufferAttribute)) return null;
    }
    count += geometry.index ? geometry.index.count : geometry.attributes.position.count;
  }
  const merged = new THREE.BufferGeometry();
  const normalMatrix = new THREE.Matrix3();
  for (const name of names) {
    const size = meshes[0].geometry.attributes[name].itemSize;
    const out = new Float32Array(count * size);
    let o = 0;
    for (const mesh of meshes) {
      if (name === 'position') mesh.updateMatrix();
      const attribute = mesh.geometry.attributes[name];
      const index = mesh.geometry.index?.array;
      const corners = index ? index.length : attribute.count;
      const { array } = attribute;
      if (name === 'position' || name === 'normal') {
        const turned = name === 'normal';
        const e = turned ? normalMatrix.getNormalMatrix(mesh.matrix).elements : mesh.matrix.elements;
        // The two matrices store their columns three and four apart.
        const w = turned ? 3 : 4;
        for (let i = 0; i < corners; i++) {
          const v = (index ? index[i] : i) * 3;
          const x = array[v];
          const y = array[v + 1];
          const z = array[v + 2];
          let px = e[0] * x + e[w] * y + e[w * 2] * z;
          let py = e[1] * x + e[w + 1] * y + e[w * 2 + 1] * z;
          let pz = e[2] * x + e[w + 2] * y + e[w * 2 + 2] * z;
          if (turned) {
            const l = Math.sqrt(px * px + py * py + pz * pz) || 1;
            px /= l;
            py /= l;
            pz /= l;
          } else {
            px += e[12];
            py += e[13];
            pz += e[14];
          }
          out[o++] = px;
          out[o++] = py;
          out[o++] = pz;
        }
      } else {
        for (let i = 0; i < corners; i++) {
          const v = (index ? index[i] : i) * size;
          for (let k = 0; k < size; k++) out[o++] = array[v + k];
        }
      }
    }
    merged.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  return merged;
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
  const gone = new Set();
  const added = [];
  for (const meshes of buckets.values()) {
    if (meshes.length < 2) continue;
    const merged = combine(meshes);
    if (!merged) continue;
    const out = new THREE.Mesh(merged, meshes[0].material);
    out.castShadow = meshes[0].castShadow;
    out.receiveShadow = meshes[0].receiveShadow;
    for (const m of meshes) gone.add(m);
    added.push(out);
  }
  if (added.length) {
    // Taken out in one go: removing thousands one at a time is slow.
    for (const m of gone) m.parent = null;
    node.children = node.children.filter((c) => !gone.has(c));
    node.add(...added);
  }
  return node;
}
