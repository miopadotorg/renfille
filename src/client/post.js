// The film pipeline: world → ambient occlusion → hands and gun → bloom → a final
// grade with sun shafts, lens flare, motion blur, aiming blur and grain.
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

import { Volume } from './volume.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Alchemy-style screen-space ambient occlusion from the depth buffer alone.
const AO_FRAG = `
  uniform sampler2D tDepth; uniform mat4 projInv, proj; uniform vec2 texel; uniform float radius;
  varying vec2 vUv;
  vec3 viewPos(vec2 uv){
    float d = texture2D(tDepth, uv).x;
    vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  void main(){
    float depth = texture2D(tDepth, vUv).x;
    if (depth >= 0.9999) { gl_FragColor = vec4(1.0); return; }
    vec3 p = viewPos(vUv);
    // Normal from the closer neighbour on each axis, so edges stay clean.
    vec3 r = viewPos(vUv + vec2(texel.x, 0.0)) - p, l = p - viewPos(vUv - vec2(texel.x, 0.0));
    vec3 u = viewPos(vUv + vec2(0.0, texel.y)) - p, d = p - viewPos(vUv - vec2(0.0, texel.y));
    vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
    float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    float screen = radius * proj[1][1] * 0.5 / -p.z;
    screen = min(screen, 0.12);
    float aspect = proj[1][1] / proj[0][0];
    float occ = 0.0;
    for (int i = 0; i < SAMPLES; i++) {
      float t = (float(i) + 0.5) / float(SAMPLES);
      float a = rot + t * 6.2831853 * 3.0;
      vec2 uv = vUv + vec2(cos(a) / aspect, sin(a)) * screen * t;
      vec3 v = viewPos(uv) - p;
      float dist2 = dot(v, v);
      float falloff = max(0.0, 1.0 - dist2 / (radius * radius * 1.6));
      occ += max(0.0, dot(n, v) - 0.025) / (dist2 + 0.04) * falloff;
    }
    float ao = clamp(1.0 - occ * (2.0 * radius / float(SAMPLES)) * 1.25, 0.0, 1.0);
    ao = mix(ao, 1.0, smoothstep(30.0, 60.0, -p.z));
    gl_FragColor = vec4(ao, -p.z, 0.0, 1.0);
  }`;

// Applies the occlusion with a small depth-aware blur.
const APPLY_FRAG = `
  uniform sampler2D tColor, tAO; uniform vec2 texel; varying vec2 vUv;
  void main(){
    vec4 c = texture2D(tColor, vUv);
    float centre = texture2D(tAO, vUv).y;
    float sum = 0.0, weight = 0.0;
    for (int x = -2; x <= 1; x++) for (int y = -2; y <= 1; y++) {
      vec2 s = texture2D(tAO, vUv + (vec2(x, y) + 0.5) * texel).xy;
      float w = 1.0 / (1.0 + abs(s.y - centre) * 8.0);
      sum += s.x * w; weight += w;
    }
    gl_FragColor = vec4(c.rgb * (sum / weight), c.a);
  }`;

const GRADE_FRAG = `
  uniform sampler2D tColor, tDepth;
  uniform vec2 sunUv, motion; uniform vec3 sunColor, shadowTint, highTint;
  uniform float aspect, time, sunStrength, damage, aim, saturation, contrast, grain;
  varying vec2 vUv;

  float sky(vec2 uv){
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
    return step(0.9999, texture2D(tDepth, uv).x);
  }
  float circle(vec2 uv, vec2 c, float r){
    vec2 d = (uv - c) * vec2(aspect, 1.0);
    return smoothstep(r, r * 0.55, length(d));
  }

  void main(){
    vec2 fromMid = vUv - 0.5;
    float edge = dot(fromMid, fromMid);

    // Colour fringes, stronger at the edges and when hit.
    vec2 ca = fromMid * edge * (0.006 + damage * 0.05);
    vec3 col = vec3(texture2D(tColor, vUv - ca).r, texture2D(tColor, vUv).g, texture2D(tColor, vUv + ca).b);

    // Motion blur from turning, and soft edges while aiming.
    vec2 smear = motion + fromMid * aim * smoothstep(0.04, 0.3, edge) * 0.035;
    if (dot(smear, smear) > 0.000001) {
      vec3 acc = col;
      for (int i = 1; i <= 7; i++) acc += texture2D(tColor, vUv - smear * (float(i) / 7.0)).rgb;
      col = acc / 8.0;
    }

    if (sunStrength > 0.0) {
      // Shafts: march towards the sun, gathering open sky.
      vec2 step_ = (sunUv - vUv) / float(RAYS);
      float jitter = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
      float light = 0.0, fade = 1.0;
      vec2 uv = vUv + step_ * jitter;
      for (int i = 0; i < RAYS; i++) {
        vec2 d = (uv - sunUv) * vec2(aspect, 1.0);
        light += sky(uv) * exp(-dot(d, d) * 22.0) * fade;
        fade *= 0.965;
        uv += step_;
      }
      col += sunColor * light / float(RAYS) * sunStrength * 0.62;

      // Lens flare, only while the sun itself is unobstructed.
      float open = (sky(sunUv) + sky(sunUv + vec2(0.006, 0.0)) + sky(sunUv - vec2(0.006, 0.0)) + sky(sunUv + vec2(0.0, 0.01)) + sky(sunUv - vec2(0.0, 0.01))) / 5.0;
      if (open > 0.0) {
        vec2 axis = vec2(0.5) - sunUv;
        vec3 flare = vec3(0.10, 0.07, 0.04) * circle(vUv, sunUv + axis * 0.55, 0.035)
          + vec3(0.03, 0.08, 0.10) * circle(vUv, sunUv + axis * 1.25, 0.075)
          + vec3(0.08, 0.04, 0.09) * circle(vUv, sunUv + axis * 1.7, 0.045);
        vec2 d = (vUv - sunUv) * vec2(aspect, 1.0);
        flare += sunColor * 0.16 * exp(-abs(d.y) * 130.0) * exp(-abs(d.x) * 5.0);
        col += flare * open * sunStrength;
      }
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>

    // Grade in display space.
    vec3 g = gl_FragColor.rgb;
    float lum = dot(g, vec3(0.2126, 0.7152, 0.0722));
    g = mix(vec3(lum), g, saturation);
    g = (g - 0.5) * contrast + 0.5;
    g += shadowTint * (1.0 - smoothstep(0.0, 0.55, lum)) + highTint * smoothstep(0.45, 1.0, lum);
    g *= 1.0 - edge * 0.38;
    g = mix(g, vec3(g.r * 0.9 + 0.12, g.g * 0.35, g.b * 0.35), damage * smoothstep(0.08, 0.5, edge));
    float n = fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.7, vec2(12.9898, 78.233))) * 43758.5453);
    g += (n - 0.5) * grain;
    gl_FragColor.rgb = clamp(g, 0.0, 1.0);
  }`;

// Colour looks per kind of sky.
const LOOKS = {
  industry: { saturation: 1.08, contrast: 1.07, shadow: [-0.006, 0.002, 0.022], high: [0.022, 0.006, -0.012] },
  town: { saturation: 1.12, contrast: 1.05, shadow: [0.0, 0.004, 0.012], high: [0.018, 0.008, -0.01] },
  mountains: { saturation: 0.94, contrast: 1.08, shadow: [-0.008, 0.002, 0.022], high: [-0.004, 0.002, 0.01] },
  city: { saturation: 1.18, contrast: 1.09, shadow: [0.008, -0.004, 0.024], high: [-0.006, 0.006, 0.016] },
};

const pass = (fragmentShader, uniforms, defines = {}) =>
  new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false }));

export class Post {
  // level: 'medium' | 'high' | 'ultra'
  constructor(renderer, level) {
    this.renderer = renderer;
    this.level = level;
    const samples = level === 'medium' ? 2 : 4;
    const hdr = { type: THREE.HalfFloatType, samples };
    this.world = new THREE.WebGLRenderTarget(1, 1, hdr);
    this.world.depthTexture = new THREE.DepthTexture(1, 1);
    this.color = new THREE.WebGLRenderTarget(1, 1, hdr);

    if (level === 'ultra') {
      this.ao = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
      this.aoQuad = pass(AO_FRAG, {
        tDepth: { value: this.world.depthTexture }, projInv: { value: new THREE.Matrix4() }, proj: { value: new THREE.Matrix4() },
        texel: { value: new THREE.Vector2() }, radius: { value: 0.75 },
      }, { SAMPLES: 14 });
    }
    // Copies the world into the colour buffer, with occlusion when available.
    this.applyQuad = level === 'ultra'
      ? pass(APPLY_FRAG, { tColor: { value: this.world.texture }, tAO: { value: this.ao.texture }, texel: { value: new THREE.Vector2() } })
      : pass(`uniform sampler2D tColor; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tColor, vUv); }`, { tColor: { value: this.world.texture } });

    this.bloom = level === 'medium' ? null : new UnrealBloomPass(new THREE.Vector2(256, 256), 0.34, 0.55, 0.92);

    this.volume = level === 'medium' ? null : new Volume(this.world.depthTexture, level === 'ultra');

    this.grade = pass(GRADE_FRAG, {
      tColor: { value: this.color.texture }, tDepth: { value: this.world.depthTexture },
      sunUv: { value: new THREE.Vector2() }, motion: { value: new THREE.Vector2() },
      sunColor: { value: new THREE.Color() }, shadowTint: { value: new THREE.Vector3() }, highTint: { value: new THREE.Vector3() },
      aspect: { value: 1 }, time: { value: 0 }, sunStrength: { value: 0 }, damage: { value: 0 }, aim: { value: 0 },
      saturation: { value: 1 }, contrast: { value: 1 }, grain: { value: 0.022 },
    }, { RAYS: level === 'medium' ? 14 : 28 });
    this.grade.material.toneMapped = true;
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.sunBase = 1;
    this.v = new THREE.Vector3();
    this.size = new THREE.Vector2();
  }

  setTheme(theme) {
    const look = LOOKS[theme.horizon] || LOOKS.industry;
    const u = this.grade.material.uniforms;
    u.saturation.value = look.saturation;
    u.contrast.value = look.contrast;
    u.shadowTint.value.set(...look.shadow);
    u.highTint.value.set(...look.high);
    u.sunColor.value.set(theme.sun.color);
    this.sunDir.set(...theme.sun.dir).normalize();
    // The moon casts fainter shafts, falling snow hides them.
    this.sunBase = theme.night ? 0.45 : theme.snowfall ? 0.5 : 1;
  }

  // The visible sun, when the sky is a photograph.
  setSun(dir) {
    this.sunDir.copy(dir).normalize();
  }

  // The level the haze is lit by.
  setLevel(level, map, flashes) {
    this.volume?.setLevel(level, map, flashes);
  }

  setSize() {
    this.renderer.getDrawingBufferSize(this.size);
    const w = this.size.x;
    const h = this.size.y;
    this.world.setSize(w, h);
    this.color.setSize(w, h);
    this.bloom?.setSize(w, h);
    this.volume?.setSize(w, h);
    if (this.ao) {
      const aw = Math.ceil(w / 2);
      const ah = Math.ceil(h / 2);
      this.ao.setSize(aw, ah);
      this.aoQuad.material.uniforms.texel.value.set(1 / aw, 1 / ah);
      this.applyQuad.material.uniforms.texel.value.set(1 / aw, 1 / ah);
    }
    this.grade.material.uniforms.aspect.value = w / h;
  }

  // fx: {time, damage, aim, motionX, motionY}
  render(scene, camera, overlay, overlayCamera, fx) {
    const r = this.renderer;
    r.setRenderTarget(this.world);
    r.clear();
    r.render(scene, camera);

    if (this.ao) {
      const u = this.aoQuad.material.uniforms;
      u.proj.value.copy(camera.projectionMatrix);
      u.projInv.value.copy(camera.projectionMatrixInverse);
      r.setRenderTarget(this.ao);
      this.aoQuad.render(r);
    }

    r.setRenderTarget(this.color);
    r.clear();
    this.applyQuad.render(r);
    // Added before the gun is drawn, so the haze stays out in the world.
    this.volume?.render(r, camera, this.color, fx.time);
    if (overlay) {
      r.clearDepth();
      r.render(overlay, overlayCamera);
    }
    this.bloom?.render(r, null, this.color, 0, false);

    const u = this.grade.material.uniforms;
    const p = this.v.copy(this.sunDir).multiplyScalar(300).add(camera.position).project(camera);
    const facing = this.sunDir.dot(camera.getWorldDirection(this.tmp || (this.tmp = new THREE.Vector3())));
    u.sunUv.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
    u.sunStrength.value = THREE.MathUtils.smoothstep(facing, 0.25, 0.75) * this.sunBase * (this.volume ? 0.6 : 1);
    u.time.value = fx.time;
    u.damage.value = fx.damage;
    u.aim.value = fx.aim;
    u.motion.value.set(fx.motionX, fx.motionY);
    r.setRenderTarget(null);
    this.grade.render(r);
  }

  dispose() {
    for (const t of [this.world, this.color, this.ao]) t?.dispose();
    this.world.depthTexture.dispose();
    for (const q of [this.aoQuad, this.applyQuad, this.grade]) {
      q?.material.dispose();
      q?.dispose();
    }
    this.bloom?.dispose();
    this.volume?.dispose();
  }
}
