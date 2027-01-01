// Reflective ambient light taken from the sky, and light cones under lamps.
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

