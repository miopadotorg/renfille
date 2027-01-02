// A particle simulation that lives on the graphics card. Position and velocity
// are kept in float textures and stepped by a shader every frame: snow, rain and
// its splashes, embers, dust, and the sparks and chips thrown by hits. They
// collide with a height map of the level, so rain stops on roofs and sparks
// bounce off floors and walls.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const EMITTERS = 8;
export const KIND = { snow: 1, rain: 2, ember: 3, dust: 4, splash: 5, spark: 6, chip: 7 };
const AMBIENT = 14; // half the width of the weather box that follows the camera

const SIM = `
  precision highp float;
  uniform sampler2D tPos, tVel, tHeight;
  uniform float dt, time, weather, weatherCount, burstCount;
  uniform vec3 eye, wind;
  uniform vec2 mapHalf;
  uniform vec4 emitAt[EMITTERS], emitDir[EMITTERS], emitSlots[EMITTERS];
  layout(location = 0) out vec4 outPos;
  layout(location = 1) out vec4 outVel;

  float hash(float n){ return fract(sin(n) * 43758.5453123); }
  vec3 curl(vec3 p){
    return vec3(sin(p.y * 1.3 + time * 0.7) + cos(p.z * 0.9 - time * 0.5),
                sin(p.z * 1.1 - time * 0.6) + cos(p.x * 1.2 + time * 0.4),
                sin(p.x * 0.8 + time * 0.5) + cos(p.y * 1.4 - time * 0.8)) * 0.5;
  }
  // x: top of what stands on the ground. y, z: underside and top of a roof.
  vec3 solids(vec2 xz){
    vec2 uv = xz / (mapHalf * 2.0) + 0.5;
    if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0) return vec3(0.0, 99.0, 0.0);
    return texture(tHeight, uv).xyz;
  }
  bool inside(vec3 p){
    vec3 s = solids(p.xz);
    return p.y < s.x || (p.y > s.y && p.y < s.z);
  }

  void spawnWeather(float id, float anywhere, out vec4 p, out vec4 v){
    float a = hash(id * 1.37 + time), b = hash(id * 2.11 + time), c = hash(id * 3.73 + time), d = hash(id * 5.19 + time);
    vec3 at = vec3(eye.x + (a - 0.5) * ${AMBIENT * 2}.0, 0.0, eye.z + (b - 0.5) * ${AMBIENT * 2}.0);
    float life = 20.0;
    vec3 vel = vec3(0.0);
    if (weather < 1.5) { at.y = mix(8.0 + c * 4.0, c * 12.0, anywhere); vel.y = -0.9; life = 16.0; }
    else if (weather < 2.5) { at.y = mix(11.0 + c * 3.0, c * 13.0, anywhere); vel = vec3(wind.x, -15.0 - d * 4.0, wind.z); life = 4.0; }
    else {
      float floorAt = solids(at.xz).x;
      bool ember = weather < 3.5;
      at.y = floorAt + (ember ? c * c * 4.0 : c * 4.5);
      life = ember ? 2.0 + d * 5.0 : 4.0 + d * 6.0;
      life *= mix(1.0, d, anywhere);
    }
    p = vec4(at, life);
    v = vec4(vel, weather + d * 0.9);
  }

  void main(){
    ivec2 cell = ivec2(gl_FragCoord.xy);
    float id = float(cell.y * textureSize(tPos, 0).x + cell.x);
    vec4 p = texelFetch(tPos, cell, 0), v = texelFetch(tVel, cell, 0);
    float kind = floor(v.w);

    if (id >= weatherCount) {
      float slot = id - weatherCount;
      if (slot >= burstCount) { outPos = vec4(0.0, -50.0, 0.0, 0.0); outVel = vec4(0.0); return; }
      for (int i = 0; i < EMITTERS; i++) {
        vec4 s = emitSlots[i];
        if (s.y <= 0.0 || mod(slot - s.x + burstCount, burstCount) >= s.y) continue;
        float a = hash(id * 1.91 + time), b = hash(id * 4.33 + time), c = hash(id * 7.07 + time), d = hash(id * 9.73 + time);
        float z = a * 2.0 - 1.0, around = b * 6.28318, ring = sqrt(1.0 - z * z);
        vec3 dir = vec3(ring * cos(around), z, ring * sin(around));
        // Throw everything out of the surface that was hit.
        dir = normalize(dir + emitDir[i].xyz * 1.1);
        float speed = emitDir[i].w * (0.25 + c * 0.75);
        float born = emitAt[i].w;
        float life = born == 6.0 ? 0.15 + d * d * 0.9 : 0.5 + d * 1.6;
        outPos = vec4(emitAt[i].xyz + emitDir[i].xyz * 0.04, life);
        outVel = vec4(dir * speed, born + d * 0.9);
        return;
      }
      if (p.w <= 0.0) { outPos = p; outVel = v; return; }
    } else if (p.w <= 0.0 || abs(kind - weather) > 0.5 && kind != 5.0) {
      spawnWeather(id, p.w == 0.0 && v.w == 0.0 ? 1.0 : 0.0, outPos, outVel);
      return;
    }

    vec3 vel = v.xyz;
    if (kind == 1.0) {
      if (dot(vel, vel) > 0.0) vel = mix(vel, wind + curl(p.xyz * 0.7) * 0.55 + vec3(0.0, -0.9, 0.0), min(1.0, dt * 2.0));
    } else if (kind == 3.0) {
      vel = mix(vel, curl(p.xyz * 0.9) * 0.8 + vec3(0.0, 0.42, 0.0), min(1.0, dt * 1.6));
    } else if (kind == 4.0) {
      vel = mix(vel, curl(p.xyz * 0.5) * 0.16 + wind * 0.08, min(1.0, dt));
    } else if (kind >= 5.0) {
      vel.y -= (kind == 5.0 ? 9.0 : 14.0) * dt;
      vel *= 1.0 - min(0.9, dt * (kind == 6.0 ? 1.8 : 0.9));
    }
    vec3 next = p.xyz + vel * dt;
    float life = p.w - dt;

    if (inside(next)) {
      if (kind == 1.0) {
        // Snow settles, then melts away.
        if (dot(vel, vel) > 0.0) life = min(life, 2.5);
        next = vec3(next.x, max(p.y, solids(next.xz).x) + 0.004, next.z);
        next.y = min(next.y, p.y);
        vel = vec3(0.0);
      } else if (kind == 2.0) {
        vec3 s = solids(next.xz);
        next.y = (next.y > s.y ? s.z : s.x) + 0.012;
        float a = hash(id + time) * 6.28318, r = 0.4 + hash(id * 3.1 + time);
        vel = vec3(cos(a) * r, 0.7 + hash(id * 5.7 + time), sin(a) * r);
        life = 0.22;
        v.w = 5.0 + fract(v.w);
      } else if (kind == 3.0 || kind == 4.0) {
        life = 0.0;
      } else if (!inside(vec3(p.x, next.y, p.z))) {
        vel.xz *= -0.45;
        next.xz = p.xz;
      } else {
        next.y = p.y;
        vel = vec3(vel.x * 0.6, abs(vel.y) * 0.38, vel.z * 0.6);
      }
    }
    // The weather box follows the camera.
    if (id < weatherCount) next.xz = eye.xz + mod(next.xz - eye.xz + ${AMBIENT}.0, ${AMBIENT * 2}.0) - ${AMBIENT}.0;
    outPos = vec4(next, life <= 0.0 ? -1.0 : life);
    outVel = vec4(vel, v.w);
  }`;

const DRAW_VERT = `
  uniform sampler2D tPos, tVel;
  uniform float glowing;
  varying vec2 vQuad; varying float vKind, vLife, vSeed;
  #include <fog_pars_vertex>
  void main(){
    int side = textureSize(tPos, 0).x;
    ivec2 cell = ivec2(gl_InstanceID % side, gl_InstanceID / side);
    vec4 p = texelFetch(tPos, cell, 0), v = texelFetch(tVel, cell, 0);
    float kind = floor(v.w);
    // Embers, dust and sparks add light; the rest covers what is behind.
    float lit = (kind == 3.0 || kind == 4.0 || kind == 6.0) ? 1.0 : 0.0;
    if (p.w <= 0.0 || kind < 0.5 || lit != glowing) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vQuad = position.xy; vKind = kind; vLife = p.w; vSeed = fract(v.w);
    float size = kind == 1.0 ? 0.017 : kind == 2.0 ? 0.0075 : kind == 3.0 ? 0.016 : kind == 4.0 ? 0.009 : kind == 5.0 ? 0.01 : kind == 6.0 ? 0.0085 : 0.017;
    size *= 0.7 + vSeed * 0.7;
    vec4 mvPosition = viewMatrix * vec4(p.xyz, 1.0);
    vec2 offset = position.xy * size;
    if (kind == 2.0 || kind == 6.0) {
      // Fast things smear into streaks along their path.
      vec3 vv = (viewMatrix * vec4(v.xyz, 0.0)).xyz;
      float len = length(vv.xy);
      if (len > 0.01) {
        vec2 axis = vv.xy / len;
        float stretch = max(size, len * (kind == 2.0 ? 0.022 : 0.012));
        offset = axis * position.y * stretch + vec2(axis.y, -axis.x) * position.x * size;
      }
    }
    mvPosition.xy += offset;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const DRAW_FRAG = `
  uniform vec3 chipColor; uniform float daylight;
  varying vec2 vQuad; varying float vKind, vLife, vSeed;
  #include <fog_pars_fragment>
  void main(){
    float r = length(vQuad);
    if (r > 1.0) discard;
    float soft = 1.0 - smoothstep(0.35, 1.0, r);
    // Interpolation can leave the kind a hair off a whole number.
    float k = floor(vKind + 0.5);
    vec4 c;
    if (k == 1.0) c = vec4(vec3(0.95, 0.97, 1.0) * daylight, soft * 0.85 * min(1.0, vLife));
    else if (k == 2.0) c = vec4(vec3(0.62, 0.72, 0.95) * daylight * 1.3, soft * 0.4);
    else if (k == 3.0) c = vec4(vec3(3.2, 1.1, 0.25), soft * min(1.0, vLife) * (0.6 + 0.4 * sin(vLife * 11.0 + vSeed * 40.0)));
    else if (k == 4.0) c = vec4(vec3(1.0, 0.92, 0.75) * daylight, soft * 0.24 * min(1.0, vLife));
    else if (k == 5.0) c = vec4(vec3(0.7, 0.8, 1.0) * daylight * 1.4, soft * 0.5);
    else if (k == 6.0) c = vec4(mix(vec3(2.6, 0.7, 0.1), vec3(5.0, 3.4, 1.4), smoothstep(0.0, 0.6, vLife)), soft * min(1.0, vLife * 5.0));
    else c = vec4(chipColor * (0.5 + vSeed * 0.8), (1.0 - step(0.9, r)) * min(1.0, vLife * 2.0));
    gl_FragColor = c;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// The level as seen from above, four samples to the metre.
export function heightField(map, cell = 0.25) {
  const w = Math.round((map.halfW * 2) / cell);
  const h = Math.round((map.halfD * 2) / cell);
  const data = new Float32Array(w * h * 4);
  for (let iz = 0; iz < h; iz++) {
    for (let ix = 0; ix < w; ix++) {
      const i = (iz * w + ix) * 4;
      data[i] = map.terrain ? map.terrain.heightAt(-map.halfW + (ix + 0.5) * cell, -map.halfD + (iz + 0.5) * cell) : 0;
      data[i + 1] = 99;
    }
  }
  const index = (v, half, n) => Math.max(0, Math.min(n - 1, Math.floor((v + half) / cell)));
  for (const b of map.boxes) {
    if (b.hidden) continue;
    for (let iz = index(b.z0, map.halfD, h); iz <= index(b.z1 - 0.01, map.halfD, h); iz++) {
      for (let ix = index(b.x0, map.halfW, w); ix <= index(b.x1 - 0.01, map.halfW, w); ix++) {
        const i = (iz * w + ix) * 4;
        const floor = map.terrain ? map.terrain.heightAt(-map.halfW + (ix + 0.5) * cell, -map.halfD + (iz + 0.5) * cell) : 0;
        if (b.y0 > floor + 0.6) {
          // Overhead: a roof or a lintel. The lowest one is kept.
          if (b.y0 < data[i + 1]) {
            data[i + 1] = b.y0;
            data[i + 2] = b.y1;
          }
        } else if (b.y1 > data[i]) {
          data[i] = b.y1;
        }
      }
    }
  }
  return { data, width: w, height: h };
}

export class ParticleSim {
  // side: width of the state textures; side² particles.
  constructor(renderer, side) {
    this.renderer = renderer;
    this.side = side;
    this.supported = renderer.extensions.has('EXT_color_buffer_float');
    this.root = new THREE.Group();
    if (!this.supported) return;
    const options = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, count: 2 };
    this.targets = [new THREE.WebGLRenderTarget(side, side, options), new THREE.WebGLRenderTarget(side, side, options)];
    this.total = side * side;
    this.cursor = 0;
    this.queue = [];
    this.time = 1;
    const vec4s = () => Array.from({ length: EMITTERS }, () => new THREE.Vector4());
    this.uniforms = {
      tPos: { value: null }, tVel: { value: null }, tHeight: { value: null },
      dt: { value: 0 }, time: { value: 1 }, weather: { value: 0 }, weatherCount: { value: 0 }, burstCount: { value: 0 },
      eye: { value: new THREE.Vector3() }, wind: { value: new THREE.Vector3() }, mapHalf: { value: new THREE.Vector2(1, 1) },
      emitAt: { value: vec4s() }, emitDir: { value: vec4s() }, emitSlots: { value: vec4s() },
    };
    this.step = new FullScreenQuad(new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: `in vec3 position; void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: SIM,
      defines: { EMITTERS },
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
    }));

    const quad = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.attributes.position);
    geo.instanceCount = this.total;
    this.draw = { chipColor: { value: new THREE.Color() }, daylight: { value: 1 }, tPos: { value: null }, tVel: { value: null } };
    for (const glowing of [0, 1]) {
      const material = new THREE.ShaderMaterial({
        vertexShader: DRAW_VERT,
        fragmentShader: DRAW_FRAG,
        uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.draw, glowing: { value: glowing } },
        transparent: true,
        depthWrite: false,
        fog: true,
        blending: glowing ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const mesh = new THREE.Mesh(geo, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4 + glowing;
      this.root.add(mesh);
    }
    this.geometry = geo;
    this.root.visible = false;
  }

  setLevel(map) {
    if (!this.supported) return;
    const theme = map.theme;
    const u = this.uniforms;
    const field = heightField(map, map.big ? 1 : 0.25);
    u.tHeight.value?.dispose();
    const tex = new THREE.DataTexture(field.data, field.width, field.height, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    u.tHeight.value = tex;
    u.mapHalf.value.set(map.halfW, map.halfD);

    // How much of the budget the weather takes.
    const kind = theme.rain ? 'rain' : theme.snowfall ? 'snow' : theme.particles === 'embers' ? 'ember' : theme.particles === 'dust' ? 'dust' : null;
    const share = { rain: 0.2, snow: 0.5, ember: 0.05, dust: 0.08 }[kind] || 0;
    u.weather.value = KIND[kind] || 0;
    u.weatherCount.value = Math.floor(this.total * share);
    u.burstCount.value = Math.min(this.total - u.weatherCount.value, Math.floor(this.total * 0.3));
    u.wind.value.set(theme.rain ? 1.6 : 0.5, 0, theme.rain ? 0.5 : 0.25);
    this.draw.chipColor.value.set(theme.dust).multiplyScalar(0.6);
    this.draw.daylight.value = theme.night ? 0.55 : theme.horizon === 'industry' ? 0.7 : 1;
    this.queue.length = 0;
    this.cursor = 0;
    this.fresh = true;
    this.root.visible = true;
  }

  // Throws `count` particles (of a full budget) out of a point.
  burst(kind, at, normal, count, speed) {
    if (!this.supported || this.queue.length > 40) return;
    const n = Math.max(2, Math.round((count * this.total) / 65536));
    this.queue.push({ kind: KIND[kind], at: { x: at.x, y: at.y, z: at.z }, normal: normal || { x: 0, y: 1, z: 0 }, n, speed });
  }

  update(dt, eye) {
    if (!this.supported || !this.root.visible) return;
    const r = this.renderer;
    const u = this.uniforms;
    const previous = r.getRenderTarget();
    if (this.fresh) {
      for (const t of this.targets) {
        r.setRenderTarget(t);
        const colour = r.getClearColor(new THREE.Color());
        const alpha = r.getClearAlpha();
        r.setClearColor(0x000000, 0);
        r.clear();
        r.setClearColor(colour, alpha);
      }
      this.fresh = false;
    }
    this.time = (this.time + dt) % 512;
    u.dt.value = Math.min(dt, 1 / 30);
    u.time.value = this.time + 1;
    u.eye.value.copy(eye);
    for (let i = 0; i < EMITTERS; i++) {
      const e = dt > 0 ? this.queue.shift() : null;
      if (!e || !u.burstCount.value) {
        u.emitSlots.value[i].set(0, 0, 0, 0);
        continue;
      }
      u.emitAt.value[i].set(e.at.x, e.at.y, e.at.z, e.kind);
      u.emitDir.value[i].set(e.normal.x, e.normal.y, e.normal.z, e.speed);
      u.emitSlots.value[i].set(this.cursor, Math.min(e.n, u.burstCount.value), 0, 0);
      this.cursor = (this.cursor + e.n) % u.burstCount.value;
    }
    const [from, to] = this.targets;
    u.tPos.value = from.textures[0];
    u.tVel.value = from.textures[1];
    r.setRenderTarget(to);
    this.step.render(r);
    r.setRenderTarget(previous);
    this.draw.tPos.value = to.textures[0];
    this.draw.tVel.value = to.textures[1];
    this.targets.reverse();
  }

  dispose() {
    if (!this.supported) return;
    for (const t of this.targets) t.dispose();
    this.uniforms.tHeight.value?.dispose();
    this.step.material.dispose();
    this.step.dispose();
    this.geometry.dispose();
    for (const m of this.root.children) m.material.dispose();
    this.root.removeFromParent();
  }
}
