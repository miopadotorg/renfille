// Natural ground: a dense mesh of the walkable heightfield, the mountains beyond
// the arena, and the boulders. All of it shares one material that lays the flat
// ground texture on level faces and rock on steep ones, mapped from world space.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeNoise } from '../sim/terrain.js';
import { material } from './textures.js';
import { SURFACES } from './assetlist.js';

const smooth = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Samples along one axis: even inside the arena, widening towards the horizon.
function spread(half, inner, far) {
  const inside = [];
  const n = Math.ceil((half * 2) / inner);
  for (let i = 0; i <= n; i++) inside.push(-half + (i * half * 2) / n);
  const outside = [];
  for (let d = 0, step = 0.6; d < far;) {
    d += step;
    step *= 1.085;
    outside.push(half + d);
  }
  return [...outside.map((v) => -v).reverse(), ...inside, ...outside];
}

// The ground and everything beyond the walls, as one mesh. Without terrain the
// arena floor stays with the flat plane and only the mountains are built.
export function landscapeGeometry(map) {
  const { halfW, halfD, terrain } = map;
  const noise = makeNoise((map.seed || 1) * 31 + 5);
  // Big maps use the collision grid itself, which is already fine enough.
  const grain = terrain ? map.meshCell || 0.34 : 2;
  const xs = spread(halfW, grain, 190);
  const zs = spread(halfD, grain, 190);
  // Where the mountains start to rise: right at the rock face of open maps.
  const start = terrain ? 0 : 7;
  const height = (x, z) => {
    const out = Math.max(Math.abs(x) - halfW, Math.abs(z) - halfD, 0) - start;
    let h = terrain ? terrain.heightAt(x, z) : -0.02;
    if (out <= 0) {
      // Grain too fine to matter to feet or bullets.
      return terrain ? h + (noise(x * 1.9, z * 1.9, 3) - 0.5) * 0.07 : h;
    }
    const ridge = 1 - Math.abs(noise(x * 0.018 + 7, z * 0.018 + 7, 3) * 2 - 1);
    const crag = noise(x * 0.2, z * 0.2, 4) - 0.5;
    // Fine crags only near at hand, where the mesh is dense enough for them.
    const near = 1 - smooth(8, 45, out);
    h += smooth(0, terrain ? 3.5 : 12, out) * ((terrain ? 7 : 2) + crag * 5 * near);
    h += smooth(3, 80, out) * (ridge * ridge * 38 - 5) + (noise(x * 0.07, z * 0.07, 3) - 0.5) * 9 * smooth(6, 30, out);
    return h;
  };
  const pos = new Float32Array(xs.length * zs.length * 3);
  let p = 0;
  for (const z of zs) {
    for (const x of xs) {
      pos[p++] = x;
      pos[p++] = height(x, z);
      pos[p++] = z;
    }
  }
  const index = [];
  const w = xs.length;
  for (let iz = 0; iz < zs.length - 1; iz++) {
    for (let ix = 0; ix < w - 1; ix++) {
      if (!terrain) {
        const cx = (xs[ix] + xs[ix + 1]) / 2;
        const cz = (zs[iz] + zs[iz + 1]) / 2;
        if (Math.abs(cx) < halfW + 2 && Math.abs(cz) < halfD + 2) continue;
      }
      const a = iz * w + ix;
      // Split along the same diagonal as the collision triangles.
      index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

// A boulder filling its collision box: a rounded block, broken up by noise.
export function rockGeometry(b, noise, segments = 22) {
  const geo = new THREE.BoxGeometry(2, 2, 2, segments, segments, segments);
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  const pos = geo.attributes.position;
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  const cz = (b.z0 + b.z1) / 2;
  const hx = (b.x1 - b.x0) / 2;
  const hy = (b.y1 - b.y0) / 2;
  const hz = (b.z1 - b.z0) / 2;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const round = (v.x ** 4 + v.y ** 4 + v.z ** 4) ** -0.25;
    v.multiplyScalar(round);
    // Sampled in world space, so no two boulders match.
    const wx = cx + v.x * hx;
    const wy = cy + v.y * hy;
    const wz = cz + v.z * hz;
    const lumps = noise(wx * 1.1 + wy * 0.7, wz * 1.1 - wy * 0.6, 4) - 0.5;
    const grain = noise(wx * 4.3 - wy * 2.9, wz * 4.3 + wy * 3.1, 2) - 0.5;
    const s = 1.04 + lumps * 0.34 + grain * 0.07;
    pos.setXYZ(i, cx + v.x * hx * s, cy + v.y * hy * s, cz + v.z * hz * s);
  }
  geo.clearGroups();
  // Welding the six faces gives smooth normals across their seams.
  const welded = weld(geo);
  welded.computeVertexNormals();
  return welded;
}

function weld(geo) {
  const pos = geo.attributes.position;
  const seen = new Map();
  const out = [];
  const remap = new Uint32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * 500)},${Math.round(pos.getY(i) * 500)},${Math.round(pos.getZ(i) * 500)}`;
    if (!seen.has(key)) {
      seen.set(key, out.length / 3);
      out.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    remap[i] = seen.get(key);
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  result.setIndex(Array.from(geo.index.array, (i) => remap[i]));
  geo.dispose();
  return result;
}

export function mergedRocks(boxes, seed, segments) {
  if (!boxes.length) return null;
  const noise = makeNoise(seed * 13 + 1);
  const list = boxes.map((b) => rockGeometry(b, noise, segments));
  const merged = mergeGeometries(list, false);
  list.forEach((g) => g.dispose());
  return merged;
}

// The two-texture ground material, built from the same surfaces as the level.
export function groundMaterial(flatName, rockName = 'rock', snowCapped = false) {
  const flat = material(flatName);
  const rock = material(rockName);
  const metres = (name, info) => (info.mat.userData.metres ||= SURFACES[name]?.[2] || 3);
  const mat = new THREE.MeshStandardMaterial({
    map: flat.mat.map,
    normalMap: flat.mat.normalMap,
    roughnessMap: flat.mat.roughnessMap,
    roughness: 1,
    metalness: 0,
  });
  const uniforms = {
    rockMap: { value: rock.mat.map },
    rockNormal: { value: rock.mat.normalMap },
    rockOrm: { value: rock.mat.roughnessMap },
    flatScale: { value: 1 / metres(flatName, flat) },
    rockScale: { value: 1 / metres(rockName, rock) },
    flatTint: { value: flat.mat.color.clone() },
    rockTint: { value: rock.mat.color.clone() },
    capped: { value: snowCapped ? 1 : 0 },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundPos; varying vec3 vGroundNormal;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vGroundPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vGroundNormal = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGroundPos; varying vec3 vGroundNormal;
        uniform sampler2D rockMap, rockNormal, rockOrm;
        uniform float flatScale, rockScale, capped;
        uniform vec3 flatTint, rockTint;
        float groundHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float groundNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(groundHash(i), groundHash(i + vec2(1, 0)), f.x), mix(groundHash(i + vec2(0, 1)), groundHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `
        vec3 gN = normalize(vGroundNormal);
        vec3 gW = pow(abs(gN), vec3(4.0)); gW /= gW.x + gW.y + gW.z;
        vec2 uvTop = vGroundPos.xz * flatScale;
        vec2 uvX = vGroundPos.zy * rockScale, uvZ = vGroundPos.xy * rockScale, uvY = vGroundPos.xz * rockScale;
        float patchy = groundNoise(vGroundPos.xz * 0.35) * 0.65 + groundNoise(vGroundPos.xz * 1.6) * 0.35;
        float steep = smoothstep(0.06, 0.17, 1.0 - gN.y + (patchy - 0.5) * 0.09);
        // Snow settles on the shoulders of rocks and crags.
        steep *= 1.0 - capped * smoothstep(0.62, 0.86, gN.y + (patchy - 0.5) * 0.3) * 0.9;
        // A second, larger copy breaks up the repeating pattern.
        vec3 level = mix(texture2D(map, uvTop).rgb, texture2D(map, uvTop * 0.23 + 0.37).rgb, 0.35) * flatTint;
        vec3 crag = (texture2D(rockMap, uvX).rgb * gW.x + texture2D(rockMap, uvY).rgb * gW.y + texture2D(rockMap, uvZ).rgb * gW.z) * rockTint;
        crag *= 0.82 + groundNoise(vec2(vGroundPos.x + vGroundPos.z, vGroundPos.y * 3.0) * 0.4) * 0.36;
        // Far slopes are darker, with scrub and shadowed gullies.
        crag *= 1.0 - 0.34 * smoothstep(40.0, 90.0, length(vGroundPos.xz));
        diffuseColor.rgb *= mix(level, crag, steep) * (0.88 + groundNoise(vGroundPos.xz * 0.09) * 0.24);`)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = roughness * mix(texture2D(roughnessMap, uvTop).g,
          texture2D(rockOrm, uvX).g * gW.x + texture2D(rockOrm, uvY).g * gW.y + texture2D(rockOrm, uvZ).g * gW.z, steep);`)
      .replace('#include <normal_fragment_maps>', `
        vec3 nTop = texture2D(normalMap, uvTop).xyz * 2.0 - 1.0;
        vec3 nX = texture2D(rockNormal, uvX).xyz * 2.0 - 1.0;
        vec3 nY = texture2D(rockNormal, uvY).xyz * 2.0 - 1.0;
        vec3 nZ = texture2D(rockNormal, uvZ).xyz * 2.0 - 1.0;
        vec3 bumpFlat = vec3(nTop.x, 0.0, nTop.y);
        vec3 bumpRock = vec3(0.0, nX.y, nX.x) * gW.x + vec3(nY.x, 0.0, nY.y) * gW.y + vec3(nZ.x, nZ.y, 0.0) * gW.z;
        vec3 worldNormal = normalize(gN + mix(bumpFlat, bumpRock * 1.4, steep));
        normal = normalize((viewMatrix * vec4(worldNormal, 0.0)).xyz);`);
  };
  mat.customProgramCacheKey = () => 'ground';
  return mat;
}
