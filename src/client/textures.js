// Every texture is painted onto a canvas at load time, so the game ships with
// no image files.
import * as THREE from 'three';
import { makeRng } from '../core/math.js';

const SIZE = 256;
const cache = new Map();

function canvas(size = SIZE) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

function speckle(g, rng, count, colors, min = 1, max = 3, alpha = 0.35) {
  g.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    g.fillStyle = colors[rng.int(colors.length)];
    const s = rng.range(min, max);
    g.fillRect(rng() * SIZE, rng() * SIZE, s, s);
  }
  g.globalAlpha = 1;
}

// Soft blotches that wrap around the edges so tiles stay seamless.
function blotches(g, rng, count, color, rMin, rMax, alpha) {
  for (let i = 0; i < count; i++) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const r = rng.range(rMin, rMax);
    for (const dx of [-SIZE, 0, SIZE]) {
      for (const dy of [-SIZE, 0, SIZE]) {
        const grad = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        grad.addColorStop(0, color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = alpha;
        g.fillStyle = grad;
        g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  }
  g.globalAlpha = 1;
}

function bricks(g, h, rng, base, mortar, rows, cols, gap) {
  g.fillStyle = mortar;
  g.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#333';
  h.fillRect(0, 0, SIZE, SIZE);
  const bh = SIZE / rows;
  const bw = SIZE / cols;
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? bw / 2 : 0;
    for (let c = -1; c < cols; c++) {
      const x = c * bw + off;
      g.fillStyle = shade(base, rng.range(0.78, 1.18));
      g.fillRect(x + gap, r * bh + gap, bw - gap * 2, bh - gap * 2);
      h.fillStyle = `hsl(0,0%,${rng.range(62, 78)}%)`;
      h.fillRect(x + gap, r * bh + gap, bw - gap * 2, bh - gap * 2);
    }
  }
}

function cobbles(g, h, rng, base, mortar) {
  g.fillStyle = mortar;
  g.fillRect(0, 0, SIZE, SIZE);
  h.fillStyle = '#222';
  h.fillRect(0, 0, SIZE, SIZE);
  // Irregular setts: every stone shares its jittered corners with its neighbours.
  const n = 7;
  const step = SIZE / n;
  const jitter = Array.from({ length: n * n }, () => [rng.range(-0.24, 0.24) * step, rng.range(-0.18, 0.18) * step]);
  const corner = (c, r) => {
    const [dx, dy] = jitter[(((r % n) + n) % n) * n + (((c % n) + n) % n)];
    return [c * step + dx, r * step + dy];
  };
  const shades = Array.from({ length: n * n }, () => [rng.range(0.78, 1.16), rng.range(55, 85)]);
  for (let r = -1; r <= n; r++) {
    for (let c = -1; c <= n; c++) {
      const pts = [corner(c, r), corner(c + 1, r), corner(c + 1, r + 1), corner(c, r + 1)];
      const mx = pts.reduce((a, p) => a + p[0], 0) / 4;
      const my = pts.reduce((a, p) => a + p[1], 0) / 4;
      const [tone, height] = shades[(((r % n) + n) % n) * n + (((c % n) + n) % n)];
      for (const ctx of [g, h]) {
        const color = ctx === g ? shade(base, tone) : `hsl(0,0%,${height}%)`;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.lineJoin = 'round';
        ctx.lineWidth = step * 0.2;
        ctx.beginPath();
        pts.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](mx + (x - mx) * 0.74, my + (y - my) * 0.74));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  }
}

function ridges(g, h, rng, base, count) {
  const w = SIZE / count;
  for (let i = 0; i < count; i++) {
    const grad = g.createLinearGradient(i * w, 0, (i + 1) * w, 0);
    grad.addColorStop(0, shade(base, 0.72));
    grad.addColorStop(0.35, shade(base, 1.14));
    grad.addColorStop(0.7, shade(base, 0.95));
    grad.addColorStop(1, shade(base, 0.72));
    g.fillStyle = grad;
    g.fillRect(i * w, 0, w + 1, SIZE);
    const hg = h.createLinearGradient(i * w, 0, (i + 1) * w, 0);
    hg.addColorStop(0, '#333');
    hg.addColorStop(0.4, '#ddd');
    hg.addColorStop(1, '#333');
    h.fillStyle = hg;
    h.fillRect(i * w, 0, w + 1, SIZE);
  }
}

// Builds a tangent-space normal map from a greyscale height canvas.
function normalFrom(heightCanvas, strength) {
  const size = heightCanvas.width;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, size, size).data;
  const [c, g] = canvas(size);
  const out = g.createImageData(size, size);
  const at = (x, y) => src[(((y + size) % size) * size + ((x + size) % size)) * 4] / 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      out.data[i] = (-dx / len) * 127 + 128;
      out.data[i + 1] = (dy / len) * 127 + 128;
      out.data[i + 2] = (1 / len) * 127 + 128;
      out.data[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return c;
}

const containerPaint = (color) => (g, h, rng) => {
  ridges(g, h, rng, color, 12);
  blotches(g, rng, 18, 'rgba(70,32,14,1)', 6, 34, 0.35);
  speckle(g, rng, 500, ['#000', '#5a2f18', '#fff'], 1, 3, 0.2);
  for (const ctx of [g, h]) {
    ctx.fillStyle = ctx === g ? shade(color, 0.55) : '#eee';
    ctx.fillRect(0, 0, SIZE, 12);
    ctx.fillRect(0, SIZE - 12, SIZE, 12);
  }
};

const painters = {
  concrete: (g, h, rng) => {
    g.fillStyle = '#8d8c88';
    g.fillRect(0, 0, SIZE, SIZE);
    blotches(g, rng, 60, 'rgba(50,48,44,1)', 10, 50, 0.22);
    blotches(g, rng, 30, 'rgba(210,205,195,1)', 8, 40, 0.16);
    speckle(g, rng, 2600, ['#444', '#bbb', '#666'], 1, 2.4, 0.4);
    h.fillStyle = '#999';
    h.fillRect(0, 0, SIZE, SIZE);
    speckle(h, rng, 1800, ['#555', '#ccc'], 1, 3, 0.5);
    for (const ctx of [g, h]) {
      ctx.strokeStyle = ctx === g ? 'rgba(40,38,36,0.55)' : '#222';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(1, 1, SIZE - 2, SIZE - 2);
    }
    return { normal: 1.6, rough: 0.92, scale: 2.4 };
  },
  asphalt: (g, h, rng) => {
    g.fillStyle = '#626064';
    g.fillRect(0, 0, SIZE, SIZE);
    blotches(g, rng, 40, 'rgba(20,18,20,1)', 12, 60, 0.35);
    blotches(g, rng, 18, 'rgba(140,120,105,1)', 10, 50, 0.16);
    speckle(g, rng, 5000, ['#222', '#858085', '#6a625c'], 1, 2.5, 0.55);
    h.fillStyle = '#888';
    h.fillRect(0, 0, SIZE, SIZE);
    speckle(h, rng, 3500, ['#444', '#ccc'], 1, 3, 0.7);
    return { normal: 1.4, rough: 0.86, scale: 4 };
  },
  snow: (g, h, rng) => {
    g.fillStyle = '#e4ebf2';
    g.fillRect(0, 0, SIZE, SIZE);
    blotches(g, rng, 50, 'rgba(150,170,200,1)', 10, 55, 0.28);
    blotches(g, rng, 30, 'rgba(255,255,255,1)', 8, 40, 0.5);
    speckle(g, rng, 1500, ['#fff', '#b8c6da'], 1, 2, 0.7);
    h.fillStyle = '#808080';
    h.fillRect(0, 0, SIZE, SIZE);
    blotches(h, rng, 40, 'rgba(255,255,255,1)', 10, 40, 0.5);
    blotches(h, rng, 40, 'rgba(0,0,0,1)', 10, 40, 0.35);
    return { normal: 2.2, rough: 0.75, scale: 4 };
  },
  cobble: (g, h, rng) => {
    cobbles(g, h, rng, '#a8956f', '#6f5f45');
    speckle(g, rng, 2000, ['#000', '#fff'], 1, 2, 0.18);
    blotches(g, rng, 20, 'rgba(110,85,50,1)', 20, 70, 0.25);
    return { normal: 2.6, rough: 0.9, scale: 2.6 };
  },
  stone: (g, h, rng) => {
    bricks(g, h, rng, '#b6a486', '#7d6e58', 5, 3, 2.5);
    speckle(g, rng, 2200, ['#000', '#fff'], 1, 2.4, 0.18);
    return { normal: 2, rough: 0.9, scale: 2 };
  },
  brick: (g, h, rng) => {
    bricks(g, h, rng, '#8a4a38', '#5f5650', 12, 6, 2);
    speckle(g, rng, 1800, ['#000', '#caa'], 1, 2.4, 0.22);
    blotches(g, rng, 20, 'rgba(30,20,18,1)', 14, 60, 0.3);
    return { normal: 2, rough: 0.92, scale: 2.4 };
  },
  plaster: (g, h, rng, base = '#d9c9a4') => {
    g.fillStyle = base;
    g.fillRect(0, 0, SIZE, SIZE);
    blotches(g, rng, 40, 'rgba(120,95,60,1)', 12, 60, 0.18);
    blotches(g, rng, 20, 'rgba(255,248,230,1)', 10, 50, 0.3);
    speckle(g, rng, 1800, ['#7a6a4a', '#fff5dd'], 1, 2, 0.3);
    h.fillStyle = '#999';
    h.fillRect(0, 0, SIZE, SIZE);
    blotches(h, rng, 60, 'rgba(255,255,255,1)', 4, 20, 0.3);
    blotches(h, rng, 60, 'rgba(0,0,0,1)', 4, 20, 0.2);
    return { normal: 1.2, rough: 0.95, scale: 3 };
  },
  plasterWarm: (g, h, rng) => painters.plaster(g, h, rng, '#c98f63'),
  roof: (g, h, rng) => {
    bricks(g, h, rng, '#8e5a44', '#4d352a', 8, 5, 2);
    return { normal: 2.5, rough: 0.85, scale: 2 };
  },
  metal: (g, h, rng) => {
    g.fillStyle = '#6b7077';
    g.fillRect(0, 0, SIZE, SIZE);
    h.fillStyle = '#777';
    h.fillRect(0, 0, SIZE, SIZE);
    // Tread plate.
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        for (const ctx of [g, h]) {
          ctx.save();
          ctx.translate(x * 32 + 16, y * 32 + 16);
          ctx.rotate((x + y) % 2 ? 0.78 : -0.78);
          ctx.fillStyle = ctx === g ? '#8b919a' : '#eee';
          ctx.fillRect(-11, -2.5, 22, 5);
          ctx.restore();
        }
      }
    }
    blotches(g, rng, 24, 'rgba(70,40,24,1)', 8, 40, 0.28);
    speckle(g, rng, 900, ['#000', '#ccc'], 1, 2, 0.2);
    return { normal: 2, rough: 0.55, metal: 0.65, scale: 1.6 };
  },
  metalwall: (g, h, rng) => {
    ridges(g, h, rng, '#787e80', 16);
    blotches(g, rng, 22, 'rgba(100,52,22,1)', 8, 44, 0.4);
    speckle(g, rng, 500, ['#000', '#fff'], 1, 2, 0.18);
    return { normal: 2.2, rough: 0.6, metal: 0.45, scale: 2.6 };
  },
  hut: (g, h, rng) => {
    ridges(g, h, rng, '#b5532f', 10);
    blotches(g, rng, 16, 'rgba(255,255,255,1)', 10, 40, 0.2);
    speckle(g, rng, 500, ['#000', '#fff'], 1, 2, 0.16);
    return { normal: 1.6, rough: 0.7, metal: 0.2, scale: 2.4 };
  },
  rust: (g, h, rng) => {
    g.fillStyle = '#6a3f2a';
    g.fillRect(0, 0, SIZE, SIZE);
    blotches(g, rng, 70, 'rgba(150,80,30,1)', 6, 34, 0.45);
    blotches(g, rng, 50, 'rgba(36,24,20,1)', 6, 40, 0.45);
    speckle(g, rng, 3000, ['#201410', '#b5703a', '#777'], 1, 2.5, 0.35);
    h.fillStyle = '#888';
    h.fillRect(0, 0, SIZE, SIZE);
    speckle(h, rng, 1400, ['#333', '#ddd'], 2, 4, 0.5);
    for (const ctx of [g, h]) {
      ctx.fillStyle = ctx === g ? '#3c271d' : '#eee';
      for (let i = 16; i < SIZE; i += 42) {
        for (const y of [10, SIZE - 10]) {
          ctx.beginPath();
          ctx.arc(i, y, 4, 0, 7);
          ctx.fill();
        }
      }
    }
    return { normal: 2, rough: 0.65, metal: 0.5, scale: 1.8 };
  },
  hazard: (g, h, rng) => {
    g.fillStyle = '#d6a31c';
    g.fillRect(0, 0, SIZE, SIZE);
    g.fillStyle = '#23201c';
    for (let i = -SIZE; i < SIZE * 2; i += 64) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 32, 0);
      g.lineTo(i + 32 - SIZE, SIZE);
      g.lineTo(i - SIZE, SIZE);
      g.fill();
    }
    speckle(g, rng, 1500, ['#000', '#654', '#fff'], 1, 3, 0.25);
    blotches(g, rng, 14, 'rgba(60,35,20,1)', 8, 40, 0.35);
    h.fillStyle = '#888';
    h.fillRect(0, 0, SIZE, SIZE);
    return { normal: 0.5, rough: 0.6, metal: 0.3, scale: 1.4 };
  },
  wood: (g, h, rng) => {
    g.fillStyle = '#9c713f';
    g.fillRect(0, 0, SIZE, SIZE);
    h.fillStyle = '#888';
    h.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = shade('#9c713f', rng.range(0.82, 1.15));
      g.fillRect(0, (i * SIZE) / 6, SIZE, SIZE / 6 - 2);
      h.fillStyle = '#333';
      h.fillRect(0, ((i + 1) * SIZE) / 6 - 3, SIZE, 3);
    }
    g.strokeStyle = 'rgba(70,42,18,0.35)';
    for (let i = 0; i < 140; i++) {
      const y = rng() * SIZE;
      const x = rng() * SIZE;
      g.lineWidth = rng.range(0.5, 1.8);
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + 20, y + rng.range(-3, 3), x + 40, y + rng.range(-3, 3), x + rng.range(40, 110), y);
      g.stroke();
    }
    // Crate frame and brace.
    for (const ctx of [g, h]) {
      ctx.strokeStyle = ctx === g ? '#6d4a26' : '#eee';
      ctx.lineWidth = 30;
      ctx.strokeRect(15, 15, SIZE - 30, SIZE - 30);
      ctx.lineWidth = 24;
      ctx.beginPath();
      ctx.moveTo(30, SIZE - 30);
      ctx.lineTo(SIZE - 30, 30);
      ctx.stroke();
      ctx.fillStyle = ctx === g ? '#333' : '#fff';
      for (const x of [14, SIZE - 14]) {
        for (const y of [14, SIZE - 14]) {
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, 7);
          ctx.fill();
        }
      }
    }
    return { normal: 2, rough: 0.85, fit: true };
  },
  crateMetal: (g, h, rng) => {
    const out = painters.wood(g, h, rng);
    g.globalCompositeOperation = 'color';
    g.fillStyle = '#5c7468';
    g.fillRect(0, 0, SIZE, SIZE);
    g.globalCompositeOperation = 'source-over';
    speckle(g, rng, 900, ['#000', '#fff'], 1, 2, 0.15);
    return { ...out, rough: 0.5, metal: 0.4 };
  },
  containerRed: (g, h, rng) => {
    containerPaint('#9b3a30')(g, h, rng);
    return { normal: 2.4, rough: 0.6, metal: 0.35, scale: 2.6 };
  },
  containerBlue: (g, h, rng) => {
    containerPaint('#2f5b86')(g, h, rng);
    return { normal: 2.4, rough: 0.6, metal: 0.35, scale: 2.6 };
  },
  containerGreen: (g, h, rng) => {
    containerPaint('#4c6e4a')(g, h, rng);
    return { normal: 2.4, rough: 0.6, metal: 0.35, scale: 2.6 };
  },
  containerOrange: (g, h, rng) => {
    containerPaint('#c06c22')(g, h, rng);
    return { normal: 2.4, rough: 0.6, metal: 0.35, scale: 2.6 };
  },
  barrel: (g, h, rng) => {
    containerPaint('#7b4630')(g, h, rng);
    return { normal: 1.2, rough: 0.55, metal: 0.5, scale: 1.1 };
  },
  tank: (g, h, rng) => {
    painters.concrete(g, h, rng);
    g.globalCompositeOperation = 'screen';
    g.fillStyle = '#546674';
    g.fillRect(0, 0, SIZE, SIZE);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#c4442f';
    g.fillRect(0, 96, SIZE, 24);
    return { normal: 0.6, rough: 0.45, metal: 0.45, scale: 3.4 };
  },
  clay: (g, h, rng) => {
    painters.plaster(g, h, rng, '#b4673f');
    return { normal: 1, rough: 0.9, scale: 1.4 };
  },
};

export function material(name) {
  if (cache.has(name)) return cache.get(name);
  const rng = makeRng([...name].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7));
  const [c, g] = canvas();
  const [hc, h] = canvas();
  h.fillStyle = '#808080';
  h.fillRect(0, 0, SIZE, SIZE);
  const info = (painters[name] || painters.concrete)(g, h, rng);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  const normalMap = new THREE.CanvasTexture(normalFrom(hc, info.normal));
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    roughness: info.rough ?? 0.9,
    metalness: info.metal ?? 0,
    vertexColors: true,
  });
  const result = { mat, scale: info.scale || 2, fit: !!info.fit };
  cache.set(name, result);
  return result;
}

// Round soft dot used for particles, smoke and glows.
export function softSprite(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', noisy = false) {
  const [c, g] = canvas(128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  if (noisy) {
    const rng = makeRng(99);
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 70; i++) {
      const x = rng.range(10, 118);
      const y = rng.range(10, 118);
      const r = rng.range(6, 20);
      const hole = g.createRadialGradient(x, y, 0, x, y, r);
      hole.addColorStop(0, 'rgba(0,0,0,0.28)');
      hole.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = hole;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function flashSprite() {
  const [c, g] = canvas(128);
  g.translate(64, 64);
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, 62);
  grad.addColorStop(0, 'rgba(255,255,240,1)');
  grad.addColorStop(0.25, 'rgba(255,214,120,0.95)');
  grad.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grad;
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = i % 2 ? 18 : i % 4 ? 42 : 62;
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function holeSprite() {
  const [c, g] = canvas(64);
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 28);
  grad.addColorStop(0, 'rgba(8,6,5,1)');
  grad.addColorStop(0.3, 'rgba(15,12,10,0.9)');
  grad.addColorStop(0.55, 'rgba(60,52,45,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function textSprite(text, { color = '#fff', bg = null, font = 'bold 64px system-ui, sans-serif', w = 256, h = 96 } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (bg) {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
  }
  g.font = font;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 3);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
