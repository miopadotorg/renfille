// Volumetric light. Each pixel's view ray is marched through thin haze at half
// resolution: where the sun's shadow map says the air is lit it glows, so roofs
// and walls cast shafts, and lamps and explosions bloom into the air around them.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const LAMPS = 8;
const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const MARCH = `
  precision highp sampler2DShadow;
  uniform sampler2D tDepth; uniform sampler2DShadow tShadow;
  uniform mat4 projInv, camWorld, shadowMatrix;
  uniform vec3 sunDir, sunColor;
  uniform float density, time, shadowed;
  uniform vec4 lamp[LAMPS]; uniform vec3 lampColor[LAMPS];
  varying vec2 vUv;

  float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }

  void main(){
    float depth = texture2D(tDepth, vUv).x;
    vec4 v = projInv * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    v /= v.w;
    vec3 origin = camWorld[3].xyz;
    vec3 ray = (camWorld * v).xyz - origin;
    float dist = length(ray);
    vec3 dir = ray / dist;
    float reach = min(dist, 46.0);
    float dt = reach / float(STEPS);
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

    // Forward scattering: haze is brightest looking towards the sun.
    float g = 0.56;
    float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * dot(dir, sunDir), 1.5);
    float light = 0.0;
    vec3 drift = vec3(time * 0.17, -time * 0.03, time * 0.11);
    for (int i = 0; i < STEPS; i++) {
      float t = (float(i) + jitter) * dt;
      vec3 p = origin + dir * t;
      float lit = 1.0;
      if (shadowed > 0.5) {
        vec4 s = shadowMatrix * vec4(p, 1.0);
        vec3 c = s.xyz / s.w;
        if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z < 1.0) lit = texture(tShadow, vec3(c.xy, c.z - 0.002));
      }
      // Haze pools near the ground and drifts.
      float thick = exp(-max(p.y, 0.0) * 0.17) * (0.35 + 1.3 * noise(p * 0.33 + drift));
      light += lit * thick * dt * exp(-t * 0.014);
    }
    vec3 colour = sunColor * light * density * phase;

    // Lamps have no shadows, so their glow has an exact answer along the ray.
    for (int i = 0; i < LAMPS; i++) {
      float range = lamp[i].w;
      if (range <= 0.0) continue;
      vec3 q = origin - lamp[i].xyz;
      float b = dot(q, dir), c = dot(q, q);
      float disc = b * b - c + range * range;
      if (disc <= 0.0) continue;
      float root = sqrt(disc);
      float t0 = max(0.0, -b - root), t1 = min(dist, -b + root);
      if (t1 <= t0) continue;
      float h = sqrt(max(c - b * b, 0.09));
      float glow = (atan((t1 + b) / h) - atan((t0 + b) / h)) / h - (t1 - t0) / (range * range);
      colour += lampColor[i] * max(glow, 0.0);
    }
    gl_FragColor = vec4(colour, -v.z);
  }`;

// Adds the half-size result to the picture without letting it leak across edges.
const COMPOSITE = `
  uniform sampler2D tVolume, tDepth; uniform mat4 projInv; uniform vec2 texel;
  varying vec2 vUv;
  void main(){
    float depth = texture2D(tDepth, vUv).x;
    vec4 v = projInv * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    float z = -v.z / v.w;
    vec3 sum = vec3(0.0); float weight = 0.0;
    for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
      vec4 s = texture2D(tVolume, vUv + vec2(x, y) * texel * 0.85);
      float w = exp(-float(x * x + y * y) * 0.3) / (1.0 + abs(s.a - z) / (0.2 + z * 0.05) * 3.0);
      sum += s.rgb * w; weight += w;
    }
    gl_FragColor = vec4(sum / max(weight, 1e-4), 0.0);
  }`;

const quad = (fragmentShader, uniforms, extra = {}) =>
  new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra }));

export class Volume {
  constructor(depthTexture, ultra) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.march = quad(MARCH, {
      tDepth: { value: depthTexture }, tShadow: { value: null },
      projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, shadowMatrix: { value: new THREE.Matrix4() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() },
      density: { value: 0 }, time: { value: 0 }, shadowed: { value: 0 },
      lamp: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4()) },
      lampColor: { value: Array.from({ length: LAMPS }, () => new THREE.Color()) },
    }, { defines: { STEPS: ultra ? 44 : 24, LAMPS } });
    this.composite = quad(COMPOSITE, {
      tVolume: { value: this.target.texture }, tDepth: { value: depthTexture },
      projInv: { value: new THREE.Matrix4() }, texel: { value: new THREE.Vector2() },
    }, { transparent: true, blending: THREE.AdditiveBlending });
    this.sun = null;
    this.lamps = [];
    this.flashes = [];
    this.strength = 0;
  }

  setLevel(level, map, flashes = []) {
    const theme = map.theme;
    this.sun = level.sun;
    this.flashes = flashes;
    // How thick the haze is, and how much lamps glow in it.
    const density = theme.night ? 0.011 : theme.snowfall ? 0.012 : theme.horizon === 'industry' ? 0.026 : map.terrain ? 0.01 : 0.011;
    const glow = theme.night ? 0.05 : theme.horizon === 'industry' ? 0.03 : theme.snowfall ? 0.018 : 0.008;
    const u = this.march.material.uniforms;
    u.density.value = density;
    u.sunColor.value.copy(level.sun.color).multiplyScalar(level.sun.intensity);
    u.sunDir.value.copy(level.sun.position).normalize();
    this.lamps = map.lights.map((l) => ({
      pos: new THREE.Vector3(l.x, l.y, l.z),
      range: l.range * 0.6,
      colour: new THREE.Color(l.color).multiplyScalar(l.intensity * glow),
    }));
    this.strength = glow;
  }

  setSize(w, h) {
    const hw = Math.ceil(w / 2);
    const hh = Math.ceil(h / 2);
    this.target.setSize(hw, hh);
    this.composite.material.uniforms.texel.value.set(1 / hw, 1 / hh);
  }

  // Marches the haze and adds it into `into`.
  render(renderer, camera, into, time) {
    if (!this.sun) return;
    const u = this.march.material.uniforms;
    const shadow = this.sun.shadow;
    u.tShadow.value = shadow.map?.depthTexture || null;
    u.shadowed.value = shadow.map ? 1 : 0;
    u.shadowMatrix.value.copy(shadow.matrix);
    u.projInv.value.copy(camera.projectionMatrixInverse);
    u.camWorld.value.copy(camera.matrixWorld);
    u.time.value = time % 600;

    // Muzzle flashes and explosions first, then the nearest lamps.
    let n = 0;
    for (const { light } of this.flashes) {
      if (light.intensity <= 0.5 || n >= 3) continue;
      u.lamp.value[n].set(light.position.x, light.position.y, light.position.z, 9);
      u.lampColor.value[n++].copy(light.color).multiplyScalar(light.intensity * this.strength * 0.5);
    }
    const near = this.lamps.slice().sort((a, b) => a.pos.distanceToSquared(camera.position) - b.pos.distanceToSquared(camera.position));
    for (const l of near) {
      if (n >= LAMPS) break;
      u.lamp.value[n].set(l.pos.x, l.pos.y, l.pos.z, l.range);
      u.lampColor.value[n++].copy(l.colour);
    }
    while (n < LAMPS) u.lamp.value[n++].w = 0;

    renderer.setRenderTarget(this.target);
    this.march.render(renderer);
    this.composite.material.uniforms.projInv.value.copy(camera.projectionMatrixInverse);
    renderer.setRenderTarget(into);
    this.composite.render(renderer);
  }

  dispose() {
    this.target.dispose();
    for (const q of [this.march, this.composite]) {
      q.material.dispose();
      q.dispose();
    }
  }
}
