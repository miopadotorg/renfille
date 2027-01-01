// Your operator, turning on the spot beside the menu with the chosen weapon.
import * as THREE from 'three';
import { SoldierModel, TEAM_COLORS } from './characters.js';
import { buildGun } from './guns.js';
import { softSprite } from './textures.js';
import { fitWeapon } from '../sim/weapons.js';

export class Showcase {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 30);
    this.scene.add(new THREE.HemisphereLight('#dfe8ff', '#5a4a3c', 1.4));
    const key = new THREE.DirectionalLight('#fff1dc', 2.4);
    key.position.set(2, 3, 4);
    const rim = new THREE.DirectionalLight(TEAM_COLORS[0], 3);
    rim.position.set(-3, 2, -3);
    this.scene.add(key, rim);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 2.2),
      new THREE.MeshBasicMaterial({ map: softSprite('rgba(0,0,0,0.85)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 0.745, 64),
      new THREE.MeshBasicMaterial({ color: TEAM_COLORS[0], transparent: true, opacity: 0.8 }),
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.002;
    this.scene.add(shadow, halo);

    this.model = new SoldierModel(0);
    this.scene.add(this.model.root);
    this.stand = new THREE.Group();
    this.scene.add(this.stand);
    this.time = 0;
    this.spin = 0;
    this.gunKey = '';
    this.pose = {
      yaw: Math.PI, pitch: -0.05, vel: { x: 0, y: 0, z: 0 }, onGround: true, crouching: false,
      sliding: 0, sprinting: false, reloading: 0, throwing: 0, meleeT: 0, weapon: { def: null },
    };
  }

  // Dragging turns the operator.
  drag(dx) {
    this.spin += dx * 0.01;
  }

  update(dt, choice, gunsmith) {
    this.time += dt;
    const def = fitWeapon(choice.primary, choice.attach[choice.primary]);
    this.pose.weapon.def = def;
    this.pose.yaw = Math.PI + Math.sin(this.time * 0.45) * 0.55 + this.spin;
    this.model.update(this.pose, { x: 0, y: 0, z: 0 }, dt);

    // The gunsmith also shows the weapon up close.
    const key = def.id + Object.values(def.attach).join();
    if (key !== this.gunKey) {
      this.gunKey = key;
      this.stand.clear();
      const gun = buildGun(def.id, def.attach);
      const box = new THREE.Box3().setFromObject(gun);
      gun.position.sub(box.getCenter(new THREE.Vector3()));
      this.stand.add(gun);
      this.stand.scale.setScalar(Math.min(1.5, 1.35 / box.getSize(new THREE.Vector3()).z));
    }
    this.stand.visible = gunsmith;
    this.stand.position.set(0, 0.3, 0.75);
    this.stand.rotation.set(0.08, Math.PI / 2 + Math.sin(this.time * 0.6) * 0.5, 0);
  }

  // Draws into the part of the screen to the right of the menu panel.
  render(renderer, left, width, height, gunsmith) {
    this.camera.aspect = width / height;
    const distance = 4.6 / Math.min(1, this.camera.aspect * 1.5);
    this.camera.position.set(0, 1.2, distance);
    this.camera.lookAt(0, gunsmith ? 0.88 : 0.95, 0);
    this.camera.updateProjectionMatrix();
    renderer.setRenderTarget(null);
    renderer.setViewport(left, 0, width, height);
    renderer.setScissor(left, 0, width, height);
    renderer.setScissorTest(true);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  }
}
