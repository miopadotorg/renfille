// Planar reflections. The scene is drawn once more from a camera mirrored below
// a flat surface, and puddles, wet streets, ice and fountain water show it.
import * as THREE from 'three';

const VERT = `
  uniform mat4 textureMatrix;
  attribute vec3 local;
  varying vec4 vProj; varying vec3 vWorld; varying vec3 vLocal;
  #include <fog_pars_vertex>
  void main(){
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vLocal = local;
    vProj = textureMatrix * world;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

// KIND: 0 puddle, 1 rain-soaked street, 2 ice, 3 fountain water.
const FRAG = `
  uniform sampler2D tReflect; uniform float time, live; uniform vec3 fallback;
  varying vec4 vProj; varying vec3 vWorld; varying vec3 vLocal;
  #include <fog_pars_fragment>
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p){ return noise(p) * 0.55 + noise(p * 2.1 + 3.7) * 0.3 + noise(p * 4.3 + 9.1) * 0.15; }

  // Rings spreading from raindrops, one drop per cell.
  vec2 drops(vec2 p, float t){
    vec2 cell = floor(p), f = fract(p) - 0.5;
    float seed = hash(cell);
    float age = fract(t * 1.3 + seed);
    vec2 d = f - (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.4;
    float r = length(d);
    float ring = sin((r - age * 0.45) * 55.0) * exp(-abs(r - age * 0.45) * 28.0) * (1.0 - age);
    return normalize(d + 1e-4) * ring;
  }

  void main(){
    vec2 ripple = vec2(0.0);
    float mask = 1.0, blur = 0.0;
    vec3 body = vec3(0.012, 0.016, 0.022);
    float depth = 0.92, gloss = 0.0;
  #if KIND == 0
    float edge = length(vLocal.xz) + (fbm(vWorld.xz * 2.4) - 0.5) * 0.75;
    mask = smoothstep(1.0, 0.72, edge);
    ripple = (vec2(noise(vWorld.xz * 5.0 + time * 0.5), noise(vWorld.xz * 5.0 - time * 0.4)) - 0.5) * 0.006;
  #elif KIND == 1
    float pool = smoothstep(0.43, 0.52, fbm(vWorld.xz * 0.23));
    mask = mix(0.5, 1.0, pool);
    gloss = pool * 0.35;
    blur = mix(3.6, 0.0, pool);
    ripple = (drops(vWorld.xz * 2.2, time) + drops(vWorld.xz * 2.2 + 17.3, time * 0.87)) * 0.018 * (0.3 + pool)
      + (vec2(noise(vWorld.xz * 9.0), noise(vWorld.xz * 9.0 + 5.0)) - 0.5) * 0.02 * (1.0 - pool);
  #elif KIND == 2
    float sheet = smoothstep(0.47, 0.53, fbm(vWorld.xz * 0.19 + 5.0));
    mask = sheet;
    blur = 1.2 + noise(vWorld.xz * 1.7) * 1.8;
    ripple = (vec2(noise(vWorld.xz * 2.6), noise(vWorld.xz * 2.6 + 9.0)) - 0.5) * 0.02;
    body = vec3(0.13, 0.22, 0.31);
    depth = 0.86;
    gloss = 0.14;
  #else
    ripple = vec2(
      sin(vWorld.x * 5.1 + time * 2.3) + sin(vWorld.z * 7.3 - time * 1.7) + sin((vWorld.x + vWorld.z) * 11.0 + time * 3.1),
      sin(vWorld.z * 4.7 + time * 2.0) + sin(vWorld.x * 8.9 - time * 2.6) + sin((vWorld.x - vWorld.z) * 13.0 + time * 2.8)) * 0.0045;
    body = vec3(0.018, 0.14, 0.17);
    depth = 0.9;
  #endif
    if (mask < 0.01) discard;
    vec3 view = normalize(cameraPosition - vWorld);
    float fresnel = 0.05 + 0.95 * pow(1.0 - clamp(view.y, 0.0, 1.0), 4.0);
    vec3 seen = fallback;
    if (live > 0.5) {
      vec2 uv = vProj.xy / vProj.w + ripple;
      seen = textureLod(tReflect, uv, blur).rgb;
      if (blur > 0.5) {
        vec2 step = vec2(0.0022, 0.005) * blur;
        seen = (seen * 2.0 + textureLod(tReflect, uv + step, blur).rgb + textureLod(tReflect, uv - step, blur).rgb
          + textureLod(tReflect, uv + step * vec2(1.0, -1.0), blur).rgb + textureLod(tReflect, uv - step * vec2(1.0, -1.0), blur).rgb) / 6.0;
      }
    }
    float mirror = clamp(fresnel * 1.5 + 0.2 + gloss, 0.0, 1.0);
    gl_FragColor = vec4(mix(body, seen, mirror), mask * mix(depth * 0.75, depth, fresnel));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// A flat patch with `local` running -1..1 across it.
function patch(shape, x, y, z, rx, rz) {
  const geo = shape === 'disc' ? new THREE.CircleGeometry(1, 40) : new THREE.PlaneGeometry(2, 2);
  geo.rotateX(-Math.PI / 2);
  geo.setAttribute('local', new THREE.BufferAttribute(geo.attributes.position.array.slice(), 3));
  geo.scale(rx, 1, rz);
  geo.translate(x, y, z);
  return geo;
}

export class Mirrors {
  constructor(map, decor, theme) {
    this.group = new THREE.Group();
    this.surfaces = [];
    this.target = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.camera = new THREE.PerspectiveCamera();
    this.matrix = new THREE.Matrix4();
    this.uniforms = {
      tReflect: { value: this.target.texture },
      textureMatrix: { value: this.matrix },
      time: { value: 0 },
      live: { value: 0 },
      // Shown when reflections are switched off: roughly the horizon colour.
      fallback: { value: new THREE.Color(theme.fog) },
    };
    const water = decor.find((d) => d.type === 'water');
    // One mirror camera per level: the fountain's height where there is one.
    this.height = water ? water.y : 0.004;

    if (theme.rain) this.add(1, patch('plane', 0, 0.004, 0, map.halfW, map.halfD));
    if (theme.snowfall && !map.terrain) this.add(2, patch('plane', 0, 0.004, 0, map.halfW, map.halfD));
    if (!theme.rain) {
      for (const d of decor) {
        if (d.type === 'puddle') this.add(0, patch('disc', d.x, 0.004 + Math.abs(d.x % 1) * 0.002, d.z, d.r * 1.25, d.r * 0.85));
      }
    }
    if (water) this.add(3, patch('disc', water.x, water.y, water.z, water.r, water.r));
  }

  add(kind, geometry) {
    const material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      defines: { KIND: kind },
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.uniforms },
      transparent: true,
      depthWrite: false,
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = -1;
    geometry.computeBoundingSphere();
    this.group.add(mesh);
    this.surfaces.push(mesh);
  }

  update(time) {
    this.uniforms.time.value = time % 600;
  }

  // Draws the reflection for this frame. `scale` is 0 to switch it off.
  render(renderer, scene, camera, scale) {
    this.uniforms.live.value = 0;
    if (!scale || !this.surfaces.length) return;
    camera.updateMatrixWorld();
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    if (eye.y <= this.height + 0.05) return;
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!this.surfaces.some((s) => frustum.intersectsSphere(s.geometry.boundingSphere))) return;

    const size = renderer.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(scale);
    const w = Math.max(4, Math.round(size.x));
    const h = Math.max(4, Math.round(size.y));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);

    // Mirror the camera through the surface.
    const virtual = this.camera;
    const plane = this.height;
    const rotation = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    const ahead = new THREE.Vector3(0, 0, -1).applyMatrix4(rotation).add(eye);
    const up = new THREE.Vector3(0, 1, 0).applyMatrix4(rotation);
    virtual.position.set(eye.x, 2 * plane - eye.y, eye.z);
    virtual.up.set(up.x, -up.y, up.z);
    virtual.lookAt(ahead.x, 2 * plane - ahead.y, ahead.z);
    virtual.far = camera.far;
    virtual.updateMatrixWorld();
    virtual.projectionMatrix.copy(camera.projectionMatrix);
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(virtual.projectionMatrix).multiply(virtual.matrixWorldInverse);

    // Tilt the near plane onto the surface so nothing beneath it shows.
    const clip = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, plane, 0)).applyMatrix4(virtual.matrixWorldInverse);
    const c = new THREE.Vector4(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant);
    const p = virtual.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(c.x) + p[8]) / p[0], (Math.sign(c.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    c.multiplyScalar(2 / c.dot(q));
    p[2] = c.x;
    p[6] = c.y;
    p[10] = c.z + 1 - 0.003;
    p[14] = c.w;

    const shadows = renderer.shadowMap.autoUpdate;
    const previous = renderer.getRenderTarget();
    renderer.shadowMap.autoUpdate = false;
    this.group.visible = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, virtual);
    renderer.setRenderTarget(previous);
    this.group.visible = true;
    renderer.shadowMap.autoUpdate = shadows;
    this.uniforms.live.value = 1;
  }

  dispose() {
    this.target.dispose();
    for (const s of this.surfaces) {
      s.geometry.dispose();
      s.material.dispose();
    }
  }
}
