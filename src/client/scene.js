// Turns a map description into a three.js scene: merged level geometry, sky,
// lights, props and the distant backdrop.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { landscapeGeometry, groundMaterial, mergedRocks } from './landscape.js';
import { Mirrors } from './mirrors.js';
import { material, textSprite, softSprite, wearMap } from './textures.js';
import { makeRng } from '../core/math.js';
import { tileGroup } from './tiles.js';
import { mergeByMaterial } from './merge.js';
import { propGeometry, boughs, frond } from './props.js';
import { environmentFrom, lightCone } from './atmosphere.js';

// A box with world-space UVs and darker vertices near the floor, unindexed.
const FIT = [[0, 0], [1, 0], [1, 1], [0, 1]];
const CORNERS = [0, 1, 2, 0, 2, 3];
function boxGeometry(b, scale, fit) {
  const { x0, y0, z0, x1, y1, z1 } = b;
  const faces = [
    // normal, four corners (counter-clockwise from outside), uv axes
    [[1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], 2, 1],
    [[-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], 2, 1],
    [[0, 1, 0], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], 0, 2],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0, 1],
    [[0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], 0, 1],
  ];
  // Nobody sees the underside of something standing on the floor.
  if (y0 >= 0.02) faces.push([[0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], 0, 2]);
  const count = faces.length * 6;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const col = new Float32Array(count * 3);
  let v = 0;
  for (const [n, corners, ua, va] of faces) {
    for (const i of CORNERS) {
      const c = corners[i];
      pos.set(c, v * 3);
      nor.set(n, v * 3);
      uv[v * 2] = fit ? FIT[i][0] : c[ua] / scale;
      uv[v * 2 + 1] = fit ? FIT[i][1] : c[va] / scale;
      const ao = n[1] === 1 ? 1 : c[1] < 0.05 ? 0.58 : Math.min(1, 0.86 + c[1] * 0.06);
      col[v * 3] = col[v * 3 + 1] = col[v * 3 + 2] = ao;
      v++;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function cylinderGeometry(b, scale) {
  const r = Math.min(b.x1 - b.x0, b.z1 - b.z0) / 2;
  const h = b.y1 - b.y0;
  const g = new THREE.CylinderGeometry(r, r, h, 64, 1).toNonIndexed();
  const uv = g.attributes.uv;
  const around = Math.max(1, Math.round((Math.PI * 2 * r) / scale));
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * around, uv.getY(i) * Math.max(1, h / scale));
  g.translate((b.x0 + b.x1) / 2, b.y0 + h / 2, (b.z0 + b.z1) / 2);
  const col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) {
    const y = g.attributes.position.getY(i);
    const ao = y < 0.05 ? 0.6 : 1;
    col.set([ao, ao, ao], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('tangent');
  return g;
}

const plainCache = new Map();
const plain = (color, extra = {}) => {
  const key = color + JSON.stringify(extra);
  if (!plainCache.has(key)) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
    // Polished fittings pick up scratches, so their reflections are not flat.
    if (m.metalness >= 0.5) {
      m.roughnessMap = wearMap();
      m.roughness = Math.min(1, m.roughness * 1.25);
    }
    plainCache.set(key, m);
  }
  return plainCache.get(key);
};

function mesh(geo, mat, x, y, z, parent, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r1, r2, h, n = 10) => new THREE.CylinderGeometry(r1, r2, h, n);

// One trunk does for every tree, stretched to its height.
let trunkShape = null;
const stem = () => (trunkShape ||= cyl(0.1, 0.27, 1, 8));

const DECOR = {
  neon(d, root, anim) {
    const size = Math.min(68, Math.floor(760 / d.text.length));
    const tex = textSprite(d.text, { color: d.color, w: 512, h: 128, font: `bold ${size}px system-ui, sans-serif` });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, color: new THREE.Color(2.6, 2.6, 2.6) });
    const m = mesh(new THREE.PlaneGeometry(d.w, d.w / 4), mat, d.x, d.y, d.z, root, false);
    if (d.axis === 'z') m.rotation.y = d.x < 0 ? Math.PI / 2 : -Math.PI / 2;
    else m.rotation.y = d.z < 0 ? 0 : Math.PI;
    m.userData.keep = true;
    anim.push((t) => (m.visible = Math.sin(t * 13 + d.x) + Math.sin(t * 7.3 + d.z) > -1.75));
  },
  streetlamp(d, root) {
    const metal = plain('#2b313c', { metalness: 0.6, roughness: 0.45 });
    mesh(box(0.12, 4.4, 0.12), metal, d.x, 2.2, d.z, root);
    mesh(box(1, 0.1, 0.1), metal, d.x - Math.sign(d.x) * 0.45, 4.4, d.z, root);
    mesh(box(0.42, 0.1, 0.26), new THREE.MeshStandardMaterial({ color: '#222', emissive: d.color, emissiveIntensity: 5 }), d.x - Math.sign(d.x) * 0.95, 4.32, d.z, root, false);
    root.add(lightCone(d.x - Math.sign(d.x) * 0.95, 4.3, d.z, d.color, 2.4, 0.22));
  },
  chimney(d, root) {
    mesh(cyl(0.55, 0.8, d.h, 14), material('rust').mat.clone(), d.x, d.y + d.h / 2, d.z, root).material.vertexColors = false;
    mesh(cyl(0.7, 0.7, 0.35, 14), plain('#2b2220'), d.x, d.y + d.h, d.z, root);
  },
  lamp(d, root) {
    mesh(box(0.7, 0.08, 0.25), new THREE.MeshStandardMaterial({ color: '#222', emissive: '#ffdca8', emissiveIntensity: 2.4 }), d.x, d.y, d.z, root, false);
  },
  pipe(d, root) {
    for (const s of [d.z]) {
      const m = mesh(cyl(d.r, d.r, d.len, 10), plain('#7a5b48', { metalness: 0.6, roughness: 0.4 }), d.x, d.y, s * 1, root);
      if (d.axis === 'z') m.rotation.x = Math.PI / 2;
      else m.rotation.z = Math.PI / 2;
      for (let i = -d.len / 2 + 2; i < d.len / 2; i += 4) {
        const ring = mesh(cyl(d.r * 1.35, d.r * 1.35, 0.15, 10), plain('#3b302a', { metalness: 0.5 }), d.x, d.y, s, root);
        ring.rotation.copy(m.rotation);
        if (d.axis === 'z') ring.position.z += i;
        else ring.position.x += i;
      }
    }
  },
  sign(d, root) {
    const tex = textSprite(d.text, { color: '#f6d58a', bg: '#27313a', w: 512, h: 128, font: 'bold 72px system-ui, sans-serif' });
    const m = mesh(new THREE.PlaneGeometry(d.w, d.w / 4), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide }), d.x, d.y, d.z, root, false);
    if (d.flip < 0) m.rotation.y = Math.PI;
  },
  stripe(d, root) {
    mesh(box(d.w, 0.012, d.d), plain('#c9a441', { roughness: 0.7 }), d.x, d.y, d.z, root, false);
  },
  finial(d, root) {
    mesh(new THREE.SphereGeometry(0.42, 16, 12), plain('#c9a441', { metalness: 0.8, roughness: 0.3 }), d.x, d.y + 0.35, d.z, root);
  },
  plant(d, root) {
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4;
      const leaf = mesh(new THREE.IcosahedronGeometry(0.16, 1), plain(i % 2 ? '#3f7a3a' : '#57924a', { flatShading: true }),
        d.x + Math.cos(a) * 0.55 * (i % 3), d.y + 0.1 + (i % 4) * 0.05, d.z + Math.sin(a) * 0.18, root);
      leaf.scale.set(1, 0.7, 1);
      leaf.rotation.set(a, a * 1.7, 0);
    }
  },
  stall(d, root) {
    const cloth = plain(d.color, { side: THREE.DoubleSide });
    for (const dx of [-1.25, 1.25]) {
      for (const dz of [-0.5, 0.5]) mesh(box(0.08, 2.4, 0.08), plain('#5b4127'), d.x + dx, 1.2, d.z + dz, root);
    }
    const roof = mesh(box(3, 0.06, 1.7), cloth, d.x, 2.45, d.z, root);
    roof.rotation.x = 0.14 * d.flip;
    for (let i = -2; i <= 2; i++) mesh(box(0.3, 0.07, 1.72), plain('#eee0c0'), d.x + i * 0.6, 2.455, d.z, root, false).rotation.x = 0.14 * d.flip;
    const fruit = ['#d9542c', '#e9b62f', '#6aa339'];
    for (let i = 0; i < 12; i++) {
      mesh(new THREE.SphereGeometry(0.09, 20, 14), plain(fruit[i % 3]), d.x - 1 + (i % 6) * 0.38, 1.08, d.z - 0.2 + Math.floor(i / 6) * 0.35, root, false);
    }
  },
  awning(d, root) {
    const m = mesh(box(d.d, 0.06, d.w), plain(d.color), d.x + d.dir * d.flip * (d.d / 2 + 0.1), d.y, d.z, root);
    m.rotation.z = -0.25 * d.dir * d.flip;
  },
  palm(d, root, anim) {
    let x = d.x;
    for (let i = 0; i < 18; i++) {
      // Each ring of the trunk flares where an old leaf fell away.
      const r = 0.2 - i * 0.004;
      const seg = mesh(cyl(r * 1.16, r * 0.94, 0.36, 18), plain(i % 2 ? '#8a6a42' : '#7c5d39'), x, 0.17 + i * 0.34, d.z, root);
      seg.rotation.set(0, i * 0.7, -0.05 * d.flip);
      x += 0.0175 * d.flip;
    }
    const crown = new THREE.Group();
    crown.position.set(x, 6.3, d.z);
    root.add(crown);
    const green = plain('#3e7b39', { vertexColors: true });
    for (let i = 0; i < 11; i++) {
      const leaf = mesh(frond(), green, 0, (i % 3) * 0.09 - 0.1, 0, crown);
      leaf.rotation.set(0, (i / 11) * Math.PI * 2, (i % 3) * 0.16 - 0.08, 'YZX');
      leaf.scale.setScalar(0.85 + (i % 2) * 0.12);
    }
    for (let i = 0; i < 5; i++) mesh(new THREE.SphereGeometry(0.15, 16, 12), plain('#6b4a24'), Math.cos(i * 1.26) * 0.22, -0.18, Math.sin(i * 1.26) * 0.22, crown);
    anim.push((t) => (crown.rotation.z = Math.sin(t * 0.8 + d.x) * 0.025));
  },
  // A lighter fir for woods of hundreds: four skirts of boughs on a trunk.
  tree(d, root) {
    const h = d.h;
    const trunk = plain('#4d3a2b', { roughness: 0.95 });
    const needles = plain(d.snow ? '#3c5a4e' : d.dry ? '#8a8448' : '#42703a', { vertexColors: true, roughness: 0.92, emissive: d.snow ? '#0e1c18' : d.dry ? '#1c1a0a' : '#0f1d0b' });
    const snow = plain('#e8f0f6', { vertexColors: true, roughness: 0.7 });
    mesh(stem(), trunk, d.x, d.y + h * 0.27, d.z, root).scale.y = h * 0.55;
    for (let i = 0; i < 4; i++) {
      const r = h * (0.29 - i * 0.052);
      // The lowest skirt clears a standing soldier's eyes.
      const y = d.y + h * (0.36 + i * 0.165);
      const tier = mesh(boughs(1, 1, i), needles, d.x, y, d.z, root);
      tier.scale.set(r, h * 0.3, r);
      tier.rotation.y = d.turn + i * 1.9;
      if (d.snow) {
        const cap = mesh(boughs(1, 1, i + 4), snow, d.x, y + h * 0.15, d.z, root, false);
        cap.scale.set(r * 0.5, h * 0.17, r * 0.5);
        cap.rotation.y = tier.rotation.y;
      }
    }
  },
  pine(d, root) {
    mesh(cyl(0.1, 0.24, 2.6, 16), plain('#4d382a'), d.x, 1.3, d.z, root);
    const needles = plain('#2f4f3e', { vertexColors: true, roughness: 0.9 });
    const snow = plain('#e8f0f6', { vertexColors: true, roughness: 0.7 });
    for (let i = 0; i < 7; i++) {
      const r = 1.55 - i * 0.19;
      const y = 1.15 + i * 0.52;
      mesh(boughs(r, 1.05 - i * 0.04, i), needles, d.x, y, d.z, root);
      mesh(boughs(r * 0.62, 0.62 - i * 0.025, i), snow, d.x, y + 0.5 - i * 0.012, d.z, root, false);
    }
  },
  antenna(d, root, anim) {
    const metal = plain('#c8ced6', { metalness: 0.7, roughness: 0.35 });
    mesh(cyl(0.08, 0.16, d.h, 8), metal, d.x, d.y + d.h / 2, d.z, root);
    const dish = new THREE.Group();
    dish.position.set(d.x, d.y + 3.6, d.z);
    root.add(dish);
    const bowl = mesh(new THREE.SphereGeometry(1.3, 20, 10, 0, Math.PI * 2, 0, 0.9), plain('#dfe5ec', { side: THREE.DoubleSide }), 0, 0, 1.2, dish);
    bowl.rotation.x = -Math.PI / 2;
    const tip = mesh(new THREE.SphereGeometry(0.14, 8, 8), new THREE.MeshStandardMaterial({ color: '#300', emissive: '#ff2a2a', emissiveIntensity: 3 }), d.x, d.y + d.h + 0.1, d.z, root, false);
    tip.userData.keep = true;
    anim.push((t) => {
      dish.rotation.y = t * 0.35;
      tip.visible = t % 1.6 < 0.8;
    });
  },
  banner(d, root, anim) {
    const colors = ['#b23a2e', '#2d6fa3', '#c98a24', '#3c8a5a'];
    const flags = [];
    for (let i = 0; i < 18; i++) {
      const u = i / 17 - 0.5;
      const m = mesh(new THREE.ConeGeometry(0.22, 0.45, 3), plain(colors[i % 4], { side: THREE.DoubleSide }),
        d.x + u * d.len, d.y - (0.25 - u * u) * 2.4, d.z, root, false);
      m.rotation.x = Math.PI;
      m.scale.z = 0.08;
      m.userData.keep = true;
      flags.push(m);
    }
    anim.push((t) => flags.forEach((f, i) => (f.rotation.z = Math.sin(t * 2.4 + i) * 0.14)));
  },
};

function skyDome(theme) {
  const sun = new THREE.Vector3(...theme.sun.dir).normalize();
  return new THREE.Mesh(
    new THREE.SphereGeometry(400, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(theme.sky[0]) },
        mid: { value: new THREE.Color(theme.sky[1]) },
        low: { value: new THREE.Color(theme.sky[2]) },
        sunDir: { value: sun },
        sunColor: { value: new THREE.Color(theme.sun.color) },
        time: { value: 0 },
        stars: { value: theme.night ? 1 : 0 },
      },
      vertexShader: `varying vec3 vDir;
        void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top, mid, low, sunDir, sunColor; uniform float time, stars; varying vec3 vDir;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
        void main(){
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 c = mix(low, mid, smoothstep(0.0, 0.22, h));
          c = mix(c, top, smoothstep(0.2, 0.75, h));
          vec2 uv = vDir.xz / (vDir.y + 0.25) * 2.2 + vec2(time * 0.006, 0.0);
          float n = noise(uv) * 0.55 + noise(uv * 2.7) * 0.3 + noise(uv * 7.0) * 0.15;
          float cloud = smoothstep(0.52, 0.85, n) * smoothstep(0.02, 0.2, h);
          c = mix(c, mix(low, vec3(1.0), 0.35), cloud * mix(0.65, 0.22, stars));
          if (stars > 0.0) {
            vec2 cell = floor(vDir.xz / (abs(vDir.y) + 0.35) * 190.0);
            float star = step(0.9965, hash(cell)) * smoothstep(0.08, 0.35, h) * (1.0 - cloud);
            c += vec3(star * (0.5 + 0.5 * sin(time * 2.0 + hash(cell.yx) * 40.0)) * 0.9);
          }
          float s = max(dot(normalize(vDir), sunDir), 0.0);
          c += sunColor * (pow(s, 900.0) * 3.0 + pow(s, 18.0) * 0.22);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
}

// Lit and unlit windows for distant towers.
function windowTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 64, 128);
  const rng = makeRng(77);
  const colors = ['#ffd9a0', '#bfe4ff', '#ff9ad8', '#fff3d0'];
  for (let y = 4; y < 128; y += 10) {
    for (let x = 4; x < 64; x += 10) {
      if (!rng.chance(0.34)) continue;
      g.globalAlpha = rng.range(0.35, 0.95);
      g.fillStyle = colors[rng.int(colors.length)];
      g.fillRect(x, y, 5, 5);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Silhouettes beyond the walls.
function backdrop(map, root) {
  const rng = makeRng(5);
  const kind = map.theme.horizon;
  const ring = (count, radius, make) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng() * 0.1;
      const r = radius * rng.range(0.9, 1.25);
      make(Math.cos(a) * r, Math.sin(a) * r, i);
    }
  };
  const add = (geo, color, x, y, z) => {
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, flatShading: true }));
    m.position.set(x, y, z);
    root.add(m);
    return m;
  };
  if (kind === 'industry') {
    ring(34, 55, (x, z, i) => {
      const h = rng.range(5, 18);
      add(box(rng.range(6, 14), h, rng.range(6, 14)), i % 3 ? '#3c3044' : '#4a3947', x, h / 2, z);
      if (i % 4 === 0) {
        add(cyl(1, 1.5, h + 12, 10), '#33283a', x * 0.96, (h + 12) / 2, z * 0.96);
        add(cyl(1.15, 1.15, 0.8, 10), '#ff7a4a', x * 0.96, h + 12, z * 0.96).material.emissive.set('#601500');
      }
    });
  } else if (kind === 'city') {
    const windows = windowTexture();
    ring(38, 58, (x, z, i) => {
      const h = rng.range(10, 38);
      const w = rng.range(6, 12);
      const tower = add(box(w, h, w), '#0d1022', x, h / 2, z);
      const map = windows.clone();
      map.repeat.set(Math.max(1, Math.round(w / 4)), Math.max(2, Math.round(h / 6)));
      map.offset.set(rng(), rng());
      tower.material.emissiveMap = map;
      tower.material.emissive.set('#ffffff');
      if (i % 5 === 0) {
        const beacon = add(box(0.5, 2.5, 0.5), '#200', x, h + 1.25, z);
        beacon.material.emissive.set('#ff2a2a');
      }
    });
  } else if (kind === 'town') {
    ring(44, 44, (x, z, i) => {
      const h = rng.range(5, 12);
      const w = rng.range(5, 9);
      add(box(w, h, w), ['#d8b98a', '#c99a6c', '#e6d3ad', '#b98862'][i % 4], x, h / 2, z);
      if (i % 5 === 0) {
        add(new THREE.SphereGeometry(w * 0.34, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#4f86a8', x, h, z);
      } else if (i % 7 === 0) {
        add(cyl(1, 1.2, h + 9, 8), '#d8b98a', x * 1.05, (h + 9) / 2, z * 1.05);
        add(new THREE.ConeGeometry(1.4, 2.6, 8), '#8e5a44', x * 1.05, h + 10.3, z * 1.05);
      }
    });
  }
}

// Centres the sun's shadow box a little ahead of the camera, moving it in whole
// shadow texels so that edges do not crawl.
function shadowFollower(sun, lightDir, cover) {
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), lightDir).normalize();
  const up = new THREE.Vector3().crossVectors(lightDir, right);
  const centre = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  return (camera) => {
    camera.getWorldDirection(ahead).setY(0).normalize();
    centre.copy(camera.position).addScaledVector(ahead, cover * 0.55);
    const texel = (cover * 2) / sun.shadow.mapSize.x;
    const snap = (axis) => centre.addScaledVector(axis, Math.round(centre.dot(axis) / texel) * texel - centre.dot(axis));
    snap(right);
    snap(up);
    sun.target.position.copy(centre);
    sun.position.copy(lightDir).multiplyScalar(70).add(centre);
  };
}

export function buildLevel(map, renderer, photo = null) {
  const root = new THREE.Group();
  const anim = [];
  const theme = map.theme;

  // Merge level boxes by material.
  const groups = new Map();
  const boulders = [];
  for (const b of map.boxes) {
    // The arena edge of open maps is drawn as part of the landscape.
    if (b.hidden) continue;
    if (b.shape === 'rock') {
      boulders.push(b);
      continue;
    }
    const info = material(b.mat);
    const geo = propGeometry(b, info) || (b.shape === 'cylinder'
      ? cylinderGeometry(b, info.scale)
      : boxGeometry(b, info.scale, info.fit));
    if (!groups.has(b.mat)) groups.set(b.mat, []);
    groups.get(b.mat).push(geo);
  }
  for (const [name, list] of groups) {
    const merged = mergeGeometries(list, false);
    const m = new THREE.Mesh(merged, material(name).mat);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
    list.forEach((g) => g.dispose());
  }

  // Ground. Rain leaves it slick enough to mirror the sky and the neon.
  const ground = material(theme.ground);
  let groundMat = ground.mat;
  if (theme.rain) {
    groundMat = ground.mat.clone();
    // Standing water: the whole ground turns glossy, oil patches nearly mirror.
    groundMat.roughness = 0.36;
  }
  const gw = 260;
  const geo = new THREE.PlaneGeometry(gw, gw, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * gw) / ground.scale, (uv.getY(i) * gw) / ground.scale);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(uv.count * 3).fill(1), 3));
  // Hills and mountains replace or surround the flat floor.
  const natural = map.terrain || theme.horizon === 'mountains';
  if (!map.terrain) {
    const floor = new THREE.Mesh(geo, groundMat);
    floor.receiveShadow = true;
    root.add(floor);
  } else {
    geo.dispose();
  }
  if (natural) {
    const earth = groundMaterial(theme.ground, theme.cliff || 'rock', theme.ground === 'snow');
    const land = new THREE.Mesh(landscapeGeometry(map), earth);
    land.receiveShadow = true;
    land.castShadow = !!map.terrain;
    root.add(land);
    const stones = mergedRocks(boulders, map.seed || 1, map.rockDetail);
    if (stones) {
      const m = new THREE.Mesh(stones, earth);
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
    }
  }

  // Soft contact shadows where things meet the floor.
  const contact = new THREE.MeshBasicMaterial({
    map: softSprite('rgba(0,0,0,0.75)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
  const blobs = [];
  for (const b of map.boxes) {
    if (map.terrain || b.y0 > 0.05 || b.x1 - b.x0 > 12 || b.z1 - b.z0 > 12) continue;
    const g = new THREE.PlaneGeometry((b.x1 - b.x0) * 1.5 + 0.5, (b.z1 - b.z0) * 1.5 + 0.5);
    g.rotateX(-Math.PI / 2);
    g.translate((b.x0 + b.x1) / 2, 0.006 + blobs.length * 0.00004, (b.z0 + b.z1) / 2);
    blobs.push(g);
  }
  if (blobs.length) root.add(new THREE.Mesh(mergeGeometries(blobs), contact));

  const decor = new THREE.Group();
  for (const d of map.decor) DECOR[d.type]?.(d, decor, anim);
  const tile = map.tile || 18;
  const reach = map.tile ? Math.ceil(map.halfD / tile) + 1 : 3;
  root.add(tileGroup(mergeByMaterial(decor), tile, reach));
  tileGroup(root, tile, reach);
  // Puddles, wet streets, ice and water.
  const mirrors = new Mirrors(map, map.decor, theme);
  root.add(mirrors.group);
  anim.push((t) => mirrors.update(t));
  backdrop(map, root);

  // A photographed sky lights the level itself; otherwise one is painted.
  let env;
  const sunDir = new THREE.Vector3(...theme.sun.dir).normalize();
  const lightDir = sunDir.clone();
  let rotation = 0;
  if (photo) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    env = pmrem.fromEquirectangular(photo.texture);
    pmrem.dispose();
    if (photo.sun) {
      // Turn the sky so its sun rises where this level's shadows expect it.
      const azimuth = Math.atan2(sunDir.z, sunDir.x);
      rotation = photo.sun.azimuth - azimuth;
      const at = (elevation) => new THREE.Vector3(Math.cos(elevation) * Math.cos(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.sin(azimuth));
      sunDir.copy(at(photo.sun.elevation));
      // A setting sun would put the whole arena in shadow, so the light sits higher.
      lightDir.copy(at(Math.max(0.5, photo.sun.elevation)));
    }
  } else {
    const sky = skyDome(theme);
    root.add(sky);
    anim.push((t) => (sky.material.uniforms.time.value = t));
    // The environment map carries part of the ambient light.
    env = environmentFrom(renderer, theme, sky);
  }
  const hemi = new THREE.HemisphereLight(theme.ambient.sky, theme.ambient.ground, theme.ambient.intensity * (photo ? 0.34 : 0.68));
  root.add(hemi);
  const sun = new THREE.DirectionalLight(theme.sun.color, theme.sun.intensity);
  sun.position.copy(lightDir).multiplyScalar(70);
  sun.castShadow = true;
  // A big map keeps its shadow map sharp by moving it along with the camera.
  const cover = map.shadowReach || Math.max(map.halfW, map.halfD) * 1.25;
  Object.assign(sun.shadow.camera, { left: -cover, right: cover, top: cover, bottom: -cover, near: 10, far: 160 });
  const follow = map.shadowReach ? shadowFollower(sun, lightDir, cover) : null;
  if (follow) root.add(sun.target);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  root.add(sun);

  for (const l of map.lights) {
    const light = new THREE.PointLight(l.color, l.intensity, l.range, 1.6);
    light.position.set(l.x, l.y, l.z);
    root.add(light);
    // Indoor lamps throw a visible cone.
    if (l.y < 2.7) root.add(lightCone(l.x, l.y + 0.2, l.z, l.color, 1.5, 0.12));
  }


  return {
    root,
    sun,
    fog: new THREE.Fog(photo ? photo.haze : theme.fog, theme.fogNear, theme.fogFar),
    environment: env.texture,
    environmentIntensity: photo ? photo.ambient : theme.night ? 0.9 : theme.snowfall ? 0.38 : 0.5,
    background: photo ? photo.texture : null,
    backgroundIntensity: photo ? photo.intensity : 1,
    rotation,
    sunDir,
    mirrors,
    update(t, camera) {
      for (const fn of anim) fn(t);
      if (follow && camera) follow(camera);
    },
    dispose() {
      env.dispose();
      mirrors.dispose();
      root.traverse((o) => {
        o.geometry?.dispose();
      });
    },
  };
}
