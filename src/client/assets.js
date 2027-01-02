// Loads the photographed surfaces and skies that sit next to the page. Without
// them (opened from disk, or a failed download) the painted textures remain.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { SURFACES, SKIES, textureFile, materialsOf, filesFor } from './assetlist.js';
import { material } from './textures.js';

const BASE = 'assets/v1/';
const MAPS = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap'];

export class AssetStore {
  constructor() {
    this.manifest = null;
    this.loaded = new Map(); // file -> texture or sky
    this.pending = new Map(); // file -> promise
    this.received = new Map(); // file -> bytes so far, while in flight
    this.listeners = new Set();
    this.plain = new Map(); // material name -> the painted original
  }

  async init() {
    if (location.protocol === 'file:') return false;
    try {
      const res = await fetch(`${BASE}manifest.json`);
      if (res.ok) this.manifest = (await res.json()).files;
    } catch {
      this.manifest = null;
    }
    return !!this.manifest;
  }

  get available() {
    return !!this.manifest;
  }

  has = (file) => !!this.manifest?.[file];

  files(map, tier) {
    return this.available ? filesFor(map, tier, this.has).filter(this.has) : [];
  }

  ready(map, tier) {
    const files = this.files(map, tier);
    return files.length > 0 && files.every((f) => this.loaded.has(f));
  }

  // Downloads whatever the map still lacks. onProgress gets (done, total) bytes,
  // counting files another caller is already fetching.
  // A file that fails is skipped; that surface keeps its painted texture.
  async load(map, tier, onProgress) {
    const files = this.files(map, tier);
    const missing = files.filter((f) => !this.loaded.has(f));
    const total = missing.reduce((a, f) => a + this.manifest[f], 0);
    const report = () => {
      const done = missing.reduce((a, f) => a + (this.loaded.has(f) ? this.manifest[f] : this.received.get(f) || 0), 0);
      onProgress?.(Math.min(done, total), total);
    };
    if (onProgress) this.listeners.add(report);
    report();
    const queue = [...missing];
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        if (!this.loaded.has(file)) await this.fetch(file);
      }
    };
    try {
      await Promise.all([worker(), worker(), worker(), worker(), worker()]);
      report();
    } finally {
      this.listeners.delete(report);
    }
  }

  fetch(file) {
    if (!this.pending.has(file)) {
      const count = (n) => {
        this.received.set(file, (this.received.get(file) || 0) + n);
        for (const report of this.listeners) report();
      };
      const task = this.download(file, count)
        .then((value) => this.loaded.set(file, value))
        .catch((err) => console.warn(`asset ${file} not loaded`, err))
        .finally(() => {
          this.pending.delete(file);
          this.received.delete(file);
        });
      this.pending.set(file, task);
    }
    return this.pending.get(file);
  }

  async download(file, count) {
    const res = await fetch(BASE + file);
    if (!res.ok) throw new Error(`${res.status}`);
    const reader = res.body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      count(value.length);
    }
    const blob = new Blob(chunks);
    if (file.endsWith('.hdr')) return readSky(await blob.arrayBuffer(), file.slice(4, -4));
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const texture = new THREE.Texture(bitmap);
    texture.flipY = false;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    if (file.endsWith('_c.jpg')) texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  sky(theme) {
    return this.loaded.get(`sky/${theme.photoSky}.hdr`) || null;
  }

  // Dresses the shared materials for a map, before its level is built. Surfaces
  // without all three maps go back to paint.
  apply(map, tier) {
    const wanted = new Set(map ? materialsOf(map) : []);
    for (const name of Object.keys(SURFACES)) {
      // Nothing to put on or take off: do not paint it just to find that out.
      if (!wanted.has(name) && !this.plain.has(name)) continue;
      const entry = material(name);
      const { mat } = entry;
      const original = this.plain.get(name);
      const [asset, tint, metres] = SURFACES[name];
      const set = wanted.has(name) ? ['c', 'n', 'o'].map((k) => this.loaded.get(textureFile(asset, tier, k, this.has))) : [];
      if (set.length && set.every(Boolean)) {
        if (!original) {
          this.plain.set(name, { maps: MAPS.map((k) => mat[k]), color: mat.color.clone(), scale: entry.scale });
        }
        const [color, normal, orm] = set;
        Object.assign(mat, { map: color, normalMap: normal, aoMap: orm, roughnessMap: orm, metalnessMap: orm });
        // Tinted surfaces are stored grey, so the tint is lifted to keep its colour.
        if (tint) mat.color.set(tint).multiplyScalar(1.6);
        else mat.color.set('#ffffff');
        entry.scale = metres;
      } else if (original) {
        MAPS.forEach((k, i) => (mat[k] = original.maps[i]));
        mat.color.copy(original.color);
        entry.scale = original.scale;
        this.plain.delete(name);
      }
    }
  }

  // Frees memory held for maps other than this one.
  release(map, tier) {
    const keep = new Set(this.files(map, tier));
    for (const [file, value] of this.loaded) {
      if (keep.has(file)) continue;
      if (value.isTexture) {
        value.dispose();
        value.image.close?.();
      } else {
        value.texture.dispose();
      }
      this.loaded.delete(file);
    }
  }
}

// Reads a sky photograph and measures what the level lighting needs from it.
function readSky(buffer, name) {
  const { data, width, height } = new HDRLoader().setDataType(THREE.HalfFloatType).parse(buffer);
  const half = THREE.DataUtils.fromHalfFloat;
  const lum = (x, y) => {
    const i = (y * width + x) * 4;
    return half(data[i]) * 0.2126 + half(data[i + 1]) * 0.7152 + half(data[i + 2]) * 0.0722;
  };

  const samples = [];
  let peak = 0;
  let sunX = 0;
  let sunY = 0;
  for (let y = 0; y < height / 2; y += 4) {
    for (let x = 0; x < width; x += 4) {
      const l = lum(x, y);
      if (l > peak) {
        peak = l;
        sunX = x;
        sunY = y;
      }
      if ((x + y) % 64 === 0) samples.push(l);
    }
  }
  samples.sort((a, b) => a - b);
  const median = Math.max(1e-4, samples[samples.length >> 1]);

  // Colour just above the horizon, used for distance haze.
  const haze = [0, 0, 0];
  let n = 0;
  for (let y = Math.floor(height * 0.47); y < height * 0.495; y += 4) {
    for (let x = 0; x < width; x += 8) {
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) haze[c] += Math.min(half(data[i + c]), median * 4);
      n++;
    }
  }

  // Tame the sun disc, or reflections sparkle with single bright pixels.
  const ceiling = THREE.DataUtils.toHalfFloat(Math.min(60000, median * 90));
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) if (data[i + c] < 0x8000 && data[i + c] > ceiling) data[i + c] = ceiling;
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = true;
  texture.needsUpdate = true;

  const look = SKIES[name];
  const intensity = Math.min(40, Math.max(0.02, look.target / median));
  return {
    texture,
    intensity,
    ambient: intensity * look.ambient,
    haze: new THREE.Color(...haze.map((v) => (v / n) * intensity)),
    // Where the sun was when the photograph was taken; null under cloud.
    sun: peak > median * 40
      ? {
        azimuth: ((sunX + 0.5) / width - 0.5) * Math.PI * 2,
        elevation: (0.5 - (sunY + 0.5) / height) * Math.PI,
      }
      : null,
  };
}
