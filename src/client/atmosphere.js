// Things in the air: reflective ambient light taken from the sky, light cones
// under lamps, rain, drifting embers and dust.
import * as THREE from 'three';

// Renders the sky and a tinted ground into an environment map, so that every
// surface picks up the colour of its surroundings.
export function environmentFrom(renderer, theme, sky) {
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(sky.geometry, sky.material);
  scene.add(dome);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(380, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.ambient.ground).multiplyScalar(theme.night ? 0.35 : 0.6) }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -6;
  scene.add(ground);
  const extras = [];
  if (theme.night) {
    // Neon panels, so wet ground and gun metal have something to catch.
    for (const [color, angle] of [['#ff4fd8', 0.6], ['#4fd8ff', 2.4], ['#ffd24f', 4.2], ['#8a6aff', 5.4]]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(60, 26), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), side: THREE.DoubleSide }));
      panel.position.set(Math.cos(angle) * 120, 22, Math.sin(angle) * 120);
      panel.lookAt(0, 10, 0);
      scene.add(panel);
      extras.push(panel);
    }
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.02, 0.5, 500);
  pmrem.dispose();
  for (const m of [ground, ...extras]) {
    m.geometry.dispose();
    m.material.dispose();
  }
  return target;
}

const CONE_VERT = `varying float vH; varying vec3 vN, vView;
  void main(){ vH = uv.y; vec4 mv = modelViewMatrix * vec4(position, 1.0); vView = -mv.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * mv; }`;
const CONE_FRAG = `uniform vec3 color; uniform float power; varying float vH; varying vec3 vN, vView;
  void main(){
    float soft = pow(abs(dot(normalize(vN), normalize(vView))), 2.0);
    float a = pow(vH, 1.7) * soft * power * smoothstep(0.3, 2.5, length(vView));
    gl_FragColor = vec4(color, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// A soft cone of light hanging below a lamp.
export function lightCone(x, y, z, color, radius, power = 0.16) {
  const height = y - 0.02;
  const cone = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, radius, height, 24, 1, true),
    new THREE.ShaderMaterial({
      vertexShader: CONE_VERT,
      fragmentShader: CONE_FRAG,
      uniforms: { color: { value: new THREE.Color(color) }, power: { value: power } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
    }),
  );
  cone.position.set(x, height / 2, z);
  cone.renderOrder = 5;
  return cone;
}

const RAIN_VERT = `uniform float time; uniform vec3 eye; attribute float tail; varying float vA;
  void main(){
    vec3 p = position;
    // A box of drops that follows the camera.
    p.x = mod(p.x - eye.x + 14.0, 28.0) - 14.0 + eye.x;
    p.z = mod(p.z - eye.z + 14.0, 28.0) - 14.0 + eye.z;
    p.y = mod(p.y - time * 17.0, 13.0);
    p.y += tail * 0.55;
    p.x += tail * 0.05;
    vA = (1.0 - tail) * 0.5;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;

export class Weather {
  constructor(theme, map) {
    this.root = new THREE.Group();
    this.uniforms = { time: { value: 0 }, eye: { value: new THREE.Vector3() } };
    this.motes = null;
    if (theme.rain) this.initRain();
    if (theme.particles) this.initMotes(theme.particles, map);
  }

  initRain() {
    const n = 1500;
    const pos = new Float32Array(n * 6);
    const tail = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 28 - 14;
      const y = Math.random() * 13;
      const z = Math.random() * 28 - 14;
      pos.set([x, y, z, x, y, z], i * 6);
      tail[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    const rain = new THREE.LineSegments(geo, new THREE.ShaderMaterial({
      vertexShader: RAIN_VERT,
      fragmentShader: `varying float vA;
        void main(){
          gl_FragColor = vec4(0.65, 0.75, 1.0, vA);
          #include <colorspace_fragment>
        }`,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
    }));
    rain.frustumCulled = false;
    this.root.add(rain);
  }

  initMotes(kind, map) {
    const embers = kind === 'embers';
    const n = embers ? 260 : 420;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos.set([(Math.random() * 2 - 1) * map.halfW, Math.random() * 7, (Math.random() * 2 - 1) * map.halfD], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.motes = new THREE.Points(geo, new THREE.PointsMaterial({
      size: embers ? 0.05 : 0.028,
      color: embers ? new THREE.Color('#ff8a3a').multiplyScalar(2.5) : new THREE.Color('#fff0c8'),
      transparent: true,
      opacity: embers ? 0.9 : 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    this.motes.frustumCulled = false;
    this.rise = embers ? 0.35 : 0.02;
    this.root.add(this.motes);
  }

  update(dt, time, eye) {
    this.uniforms.time.value = time;
    this.uniforms.eye.value.copy(eye);
    if (!this.motes) return;
    const a = this.motes.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) {
      let y = a.getY(i) + dt * this.rise * (0.4 + (i % 7) * 0.15);
      if (y > 7) y -= 7;
      a.setXYZ(i, a.getX(i) + Math.sin(time * 0.7 + i) * dt * 0.18, y, a.getZ(i) + Math.cos(time * 0.5 + i * 1.7) * dt * 0.18);
    }
    a.needsUpdate = true;
  }
}
