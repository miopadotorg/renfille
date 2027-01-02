// Combat effects moved entirely to the graphics card: debris, tracers, and the
// soft sprites of flashes, fire, dust and smoke. The processor writes each one
// once, when it starts. Where it is after that is worked out in the shaders, and
// each family is one draw call however many there are.
import * as THREE from 'three';

const COMMON = `
  uniform float uTime;
  #include <common>
  #include <fog_pars_vertex>
  const vec4 GONE = vec4(2.0, 2.0, 2.0, 1.0);
`;

const END = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
`;

// Little tumbling blocks thrown from a hit: one bounce, then a short slide.
const DEBRIS_VERTEX = `${COMMON}
  attribute vec4 aStart; // position, birth
  attribute vec4 aMove;  // velocity, life
  attribute vec4 aLook;  // size, gravity, floor height, spin
  attribute vec3 aColor;
  varying vec3 vColor;
  void main() {
    float t = uTime - aStart.w;
    float life = aMove.w;
    if (t < 0.0 || t >= life) { gl_Position = GONE; return; }
    vec3 v = aMove.xyz;
    float g = aLook.y;
    float ground = aLook.z;
    float hit = (v.y + sqrt(v.y * v.y + 2.0 * g * max(aStart.y - ground, 0.0))) / g;
    vec3 at = aStart.xyz + v * min(t, hit);
    at.y -= 0.5 * g * min(t, hit) * min(t, hit);
    if (t >= hit) {
      float up = max(g * hit - v.y, 0.0) * 0.3;
      float s = t - hit;
      at.xz += v.xz * 0.5 * min(s, 2.0 * up / g + 0.08);
      at.y = ground + max(up * s - 0.5 * g * s * s, 0.0);
    }
    float spun = min(t, hit + 0.3);
    float a = aLook.w, b = aLook.w * 2.0 + (life - spun) * 8.0;
    vec3 p = position * aLook.x * min(1.0, (life - t) / life * 2.0);
    p.yz = mat2(cos(a), sin(a), -sin(a), cos(a)) * p.yz;
    p.xz = mat2(cos(b), -sin(b), sin(b), cos(b)) * p.xz;
    vColor = aColor;
    vec4 mvPosition = viewMatrix * vec4(at + p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const DEBRIS_FRAGMENT = `
  #include <common>
  #include <fog_pars_fragment>
  varying vec3 vColor;
  void main() {
    gl_FragColor = vec4(vColor, 1.0);
    ${END}
  }
`;

const TRACER_VERTEX = `${COMMON}
  attribute vec4 aFrom; // position, birth
  attribute vec4 aDir;  // direction, length
  attribute vec4 aLook; // colour, width
  varying vec3 vColor;
  void main() {
    float d = (uTime - aFrom.w) * 210.0;
    float head = min(aDir.w, d);
    float tail = max(0.0, d - 5.0);
    if (d < 0.0 || tail >= aDir.w) { gl_Position = GONE; return; }
    vec3 along = aDir.xyz;
    vec3 side = normalize(cross(abs(along.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0), along));
    vec3 up = cross(along, side);
    vec3 at = aFrom.xyz + along * (tail + position.z * max(0.01, head - tail))
      + (side * position.x + up * position.y) * aLook.w;
    vColor = aLook.rgb;
    vec4 mvPosition = viewMatrix * vec4(at, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const TRACER_FRAGMENT = `
  #include <common>
  #include <fog_pars_fragment>
  varying vec3 vColor;
  void main() {
    gl_FragColor = vec4(vColor, 0.85);
    ${END}
  }
`;

// Sprites that face the camera, drifting, growing and fading.
const SPRITE_VERTEX = `${COMMON}
  attribute vec4 aStart; // position, birth
  attribute vec4 aMove;  // velocity, life
  attribute vec4 aShape; // size, growth, opacity, fade-in
  attribute vec4 aColor; // colour, turn
  attribute vec2 aKind;  // picture, additive
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec2 vKind;
  void main() {
    float age = uTime - aStart.w;
    float life = aMove.w;
    float left = life - age;
    if (age < 0.0 || left <= 0.0) { gl_Position = GONE; return; }
    float drag = 1.0 - exp(-age);
    vec3 at = aStart.xyz + vec3(aMove.x * drag, aMove.y * age, aMove.z * drag);
    float size = aShape.x + aShape.y * age * (left / life + 0.4);
    float fade = (aShape.w > 0.0 ? min(1.0, age / aShape.w) : 1.0) * min(1.0, left / life * 1.4);
    float c = cos(aColor.w), s = sin(aColor.w);
    vec4 mvPosition = viewMatrix * vec4(at, 1.0);
    mvPosition.xy += mat2(c, s, -s, c) * position.xy * size;
    gl_Position = projectionMatrix * mvPosition;
    vUv = uv;
    vColor = vec4(aColor.rgb, aShape.z * fade);
    vKind = aKind;
    #include <fog_vertex>
  }
`;
const SPRITE_FRAGMENT = `
  #include <common>
  #include <fog_pars_fragment>
  uniform sampler2D puff, glow, flash;
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec2 vKind;
  void main() {
    vec4 a = texture2D(puff, vUv), b = texture2D(glow, vUv), c = texture2D(flash, vUv);
    vec4 picture = vKind.x < 0.5 ? a : vKind.x < 1.5 ? b : c;
    gl_FragColor = vec4(vColor.rgb * picture.rgb, vColor.a * picture.a);
    ${END}
    // Premultiplied, so that glowing and solid sprites share one draw.
    gl_FragColor.rgb *= gl_FragColor.a;
    gl_FragColor.a *= 1.0 - step(0.5, vKind.y);
  }
`;

// A block of instances written in turn and drawn in one call.
class Ring {
  constructor(base, layout, material, capacity) {
    this.capacity = capacity;
    this.stride = Object.values(layout).reduce((a, b) => a + b, 0);
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * this.stride), this.stride);
    this.data.setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    for (const [name, attribute] of Object.entries(base.attributes)) geo.setAttribute(name, attribute);
    let offset = 0;
    for (const [name, size] of Object.entries(layout)) {
      geo.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, size, offset));
      offset += size;
    }
    geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.next = 0;
    this.until = 0;
    this.dirty = false;
  }

  // Writes one instance, over the oldest when full. It is gone by `end`.
  add(values, end) {
    if (this.next >= this.capacity) this.next = 0;
    const at = this.next * this.stride;
    this.data.array.set(values, at);
    this.data.addUpdateRange(at, this.stride);
    this.next++;
    this.until = Math.max(this.until, end);
    this.mesh.geometry.instanceCount = Math.max(this.mesh.geometry.instanceCount, this.next);
    this.dirty = true;
  }

  clear() {
    this.next = 0;
    this.mesh.geometry.instanceCount = 0;
  }

  update(time) {
    // Nothing left alive: stop drawing, and start filling from the front again.
    if (time > this.until) this.clear();
    if (this.dirty) this.data.needsUpdate = true;
    this.dirty = false;
  }
}

const PICTURES = ['puff', 'glow', 'flash'];
const SPRITE_LAYOUT = { aStart: 4, aMove: 4, aShape: 4, aColor: 4, aKind: 2 };

export class GpuFx {
  constructor(root, textures) {
    this.time = 0;
    this.textures = textures;
    this.color = new THREE.Color();
    const uTime = { value: 0 };
    this.uTime = uTime;
    const material = (vertexShader, fragmentShader, extra = {}, uniforms = {}) =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        fog: true,
        uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms, uTime },
        ...extra,
      });

    const box = new THREE.BoxGeometry(1, 1, 1);
    const bolt = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    const quad = new THREE.PlaneGeometry(1, 1);
    this.debris = new Ring(box, { aStart: 4, aMove: 4, aLook: 4, aColor: 3 }, material(DEBRIS_VERTEX, DEBRIS_FRAGMENT), 4096);
    this.tracers = new Ring(bolt, { aFrom: 4, aDir: 4, aLook: 4 },
      material(TRACER_VERTEX, TRACER_FRAGMENT, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), 768);
    const soft = material(SPRITE_VERTEX, SPRITE_FRAGMENT, {
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    }, Object.fromEntries(PICTURES.map((name) => [name, { value: null }])));
    for (const name of PICTURES) soft.uniforms[name].value = textures[name];
    this.sprites = new Ring(quad, SPRITE_LAYOUT, soft, 2048);
    // Smoke screens are rewritten every frame, as they are steered by the match.
    this.clouds = new Ring(quad, SPRITE_LAYOUT, soft, 2048);
    this.rings = [this.debris, this.tracers, this.sprites, this.clouds];
    // Over the other see-through things.
    this.sprites.mesh.renderOrder = this.clouds.mesh.renderOrder = 2;
    for (const r of this.rings) root.add(r.mesh);
  }

  chip(x, y, z, vx, vy, vz, color, size, life, gravity, floor, spin) {
    const c = this.color.set(color);
    this.debris.add([x, y, z, this.time, vx, vy, vz, life, size, gravity, floor, spin, c.r, c.g, c.b], this.time + life);
  }

  sprite(texture, at, { size = 1, grow = 0, life = 1, color = '#fff', opacity = 1, additive = false, vel = null, fadeIn = 0, turn = 0 }) {
    const c = this.color.set(color);
    const picture = PICTURES.findIndex((name) => this.textures[name] === texture);
    this.sprites.add(
      [at.x, at.y, at.z, this.time, vel?.x || 0, vel?.y || 0, vel?.z || 0, life, size, grow, opacity, fadeIn, c.r, c.g, c.b, turn, picture, additive ? 1 : 0],
      this.time + life,
    );
  }

  // One puff of a smoke screen, placed for this frame only.
  puff(x, y, z, size, opacity, color, turn) {
    const c = this.color.set(color);
    // Born now and all but everlasting, so the shader leaves it as given.
    this.clouds.add([x, y, z, this.time, 0, 0, 0, 1e6, size, 0, opacity, 0, c.r, c.g, c.b, turn, 0, 0], Infinity);
  }

  tracer(from, dir, length, color, width) {
    const c = this.color.set(color);
    this.tracers.add([from.x, from.y, from.z, this.time, dir.x, dir.y, dir.z, length, c.r, c.g, c.b, width], this.time + (length + 5) / 210);
  }

  update(dt) {
    this.time += dt;
    this.uTime.value = this.time;
    for (const r of [this.debris, this.tracers, this.sprites]) r.update(this.time);
    if (this.clouds.dirty) this.clouds.data.needsUpdate = true;
    this.clouds.dirty = false;
  }
}
