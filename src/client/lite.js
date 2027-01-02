// Low graphics shades surfaces the plain way: the same colours and textures
// under the same sun and sky, without shine, surface bumps or lamp light. On a
// weak graphics chip that work is most of every frame.
import * as THREE from 'three';

const twins = new WeakMap(); // full material → plain one
const originals = new WeakMap(); // mesh → the full material it was given

// Textures and tints are changed in place when photographs arrive or their size
// changes, so a stand-in made earlier is brought up to date.
function follow(plain, full) {
  for (const key of ['map', 'emissiveMap']) {
    if (plain[key] === full[key]) continue;
    // Gaining or losing a texture changes the shader; swapping one does not.
    if (!plain[key] !== !full[key]) plain.needsUpdate = true;
    plain[key] = full[key];
  }
  // Bare metal reflects more than it scatters, so its plain stand-in is dimmer.
  // (Textured surfaces say where they are metal in a map, not here.)
  if (full.metalness > 0.3 && !full.metalnessMap) {
    if (plain.color === full.color) plain.color = full.color.clone();
    plain.color.copy(full.color).multiplyScalar(0.75);
  }
}

function plainOf(full) {
  if (!full?.isMeshStandardMaterial) return full;
  let plain = twins.get(full);
  if (!plain) {
    if (full.liteTwin) plain = full.liteTwin();
    else {
      const { map, emissiveMap, vertexColors, transparent, opacity, side, alphaTest, depthWrite, polygonOffset, polygonOffsetFactor } = full;
      plain = new THREE.MeshLambertMaterial({ map, emissiveMap, vertexColors, transparent, opacity, side, alphaTest, depthWrite, polygonOffset, polygonOffsetFactor });
      // Colours are shared, so a later change of tint shows on both.
      plain.color = full.color;
      plain.emissive = full.emissive;
      plain.emissiveIntensity = full.emissiveIntensity;
    }
    twins.set(full, plain);
  }
  if (!full.liteTwin) follow(plain, full);
  return plain;
}

let on = false;
export function setPlain(plain) {
  on = plain;
}

// Gives everything under `root` the shading now chosen, plain or full. Call it
// for whatever is newly put in the scene.
export function shade(root) {
  root.traverse((o) => {
    if (o.isPointLight) o.visible = !on;
    if (!o.isMesh) return;
    const full = originals.get(o) ?? o.material;
    const next = !on ? full : Array.isArray(full) ? full.map(plainOf) : plainOf(full);
    if (next === o.material) return;
    originals.set(o, full);
    o.material = next;
  });
}
