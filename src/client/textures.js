// Every texture is painted onto a canvas at load time, so the game ships with
// no image files. Surfaces are full metal-rough PBR sets: albedo, normal, and a
// packed map holding ambient occlusion (red), roughness (green) and metalness
// (blue).
import * as THREE from 'three';
import { makeRng } from '../core/math.js';

// Painters work in a 256 unit square; surfaces are rendered at twice that.
const SIZE = 256;
const DETAIL = 2;
const cache = new Map();

function canvas(size = SIZE, options) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d', options)];
}

function surfaceCanvas() {
  // Read back pixel by pixel later, so kept in main memory.
  const [c, g] = canvas(SIZE * DETAIL, { willReadFrequently: true });
  g.scale(DETAIL, DETAIL);
  return [c, g];
}

// A value for the packed map.
const orm = (rough, metal = 0) => `rgb(255,${Math.round(rough * 255)},${Math.round(metal * 255)})`;

function fill(g, style) {
  g.fillStyle = style;
  g.fillRect(0, 0, SIZE, SIZE);
}

const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

// `also` is a list of [context, colour, alpha] stamped in the same places.
function speckle(g, rng, count, colors, min = 1, max = 3, alpha = 0.35, also = []) {
  for (let i = 0; i < count; i++) {
    const color = colors[rng.int(colors.length)];
    const s = rng.range(min, max);
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    for (const [ctx, c, a] of [[g, color, alpha], ...also]) {
      ctx.globalAlpha = a;
      ctx.fillStyle = c;
      ctx.fillRect(x, y, s, s);
      ctx.globalAlpha = 1;
    }
  }
}

// Soft blotches that wrap around the edges so tiles stay seamless.
function blotches(g, rng, count, color, rMin, rMax, alpha, also = []) {
  for (let i = 0; i < count; i++) {
    const x = rng() * SIZE;
    const y = rng() * SIZE;
    const r = rng.range(rMin, rMax);
    for (const [ctx, c, a] of [[g, color, alpha], ...also]) {
      // Fade to the same hue, so packed values do not drift towards black.
      const clear = c.replace(/^rgb\((.*)\)$/, 'rgba($1,0)').replace(/^rgba\((.*),[^,]+\)$/, 'rgba($1,0)');
      ctx.globalAlpha = a;
      for (const dx of [-SIZE, 0, SIZE]) {
        for (const dy of [-SIZE, 0, SIZE]) {
          const grad = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
          grad.addColorStop(0, c);
          grad.addColorStop(1, clear);
          ctx.fillStyle = grad;
          ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1;
    }
  }
}

function bricks(g, h, rng, o, base, mortar, rows, cols, gap) {
  fill(o, orm(1));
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
      o.fillStyle = orm(rng.range(0.66, 0.94));
      o.fillRect(x + gap, r * bh + gap, bw - gap * 2, bh - gap * 2);
    }
  }
}

function cobbles(g, h, rng, o, base, mortar) {
  fill(o, orm(1));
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
      // Taller setts have been polished by more feet.
      const wear = orm(0.92 - ((height - 55) / 30) * 0.42);
      for (const ctx of [g, h, o]) {
        const color = ctx === g ? shade(base, tone) : ctx === h ? `hsl(0,0%,${height}%)` : wear;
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
  const { data } = out;
  const steep = (strength * DETAIL) / 255;
  for (let y = 0; y < size; y++) {
    // The picture repeats, so the first and last rows and columns are neighbours.
    const row = y * size;
    const above = (y ? y - 1 : size - 1) * size;
    const below = (y < size - 1 ? y + 1 : 0) * size;
    for (let x = 0; x < size; x++) {
      const left = x ? x - 1 : size - 1;
      const right = x < size - 1 ? x + 1 : 0;
      const dx = (src[(row + right) * 4] - src[(row + left) * 4]) * steep;
      const dy = (src[(below + x) * 4] - src[(above + x) * 4]) * steep;
      const k = 127 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (row + x) * 4;
      data[i] = 128 - dx * k;
      data[i + 1] = 128 + dy * k;
      data[i + 2] = 128 + k;
      data[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return c;
}

const RUSTY = orm(0.95, 0.05);
const BARE = orm(0.3, 0.95);

// Painted steel: the paint is not metal, the scratches and rails are.
const containerPaint = (color) => (g, h, rng, o) => {
  ridges(g, h, rng, color, 12);
  fill(o, orm(0.46, 0.12));
  blotches(g, rng, 18, 'rgba(70,32,14,1)', 6, 34, 0.35, [[o, RUSTY, 0.85]]);
  speckle(g, rng, 500, ['#000', '#5a2f18', '#fff'], 1, 3, 0.2, [[o, BARE, 0.6]]);
  for (const ctx of [g, h, o]) {
    ctx.fillStyle = ctx === g ? shade(color, 0.55) : ctx === h ? '#eee' : orm(0.4, 0.8);
    ctx.fillRect(0, 0, SIZE, 12);
    ctx.fillRect(0, SIZE - 12, SIZE, 12);
  }
};

const painters = {
  concrete: (g, h, rng, o) => {
    fill(g, '#8d8c88');
    fill(o, orm(0.9));
    blotches(g, rng, 60, 'rgba(50,48,44,1)', 10, 50, 0.22);
    blotches(g, rng, 30, 'rgba(210,205,195,1)', 8, 40, 0.16, [[o, orm(0.6), 0.5]]);
    speckle(g, rng, 2600, ['#444', '#bbb', '#666'], 1, 2.4, 0.4);
    fill(h, '#999');
    speckle(h, rng, 1800, ['#555', '#ccc'], 1, 3, 0.5);
    for (const ctx of [g, h]) {
      ctx.strokeStyle = ctx === g ? 'rgba(40,38,36,0.55)' : '#222';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(1, 1, SIZE - 2, SIZE - 2);
    }
    return { normal: 1.6, scale: 2.4 };
  },
  asphalt: (g, h, rng, o) => {
    fill(g, '#626064');
    fill(o, orm(0.9));
    blotches(g, rng, 40, 'rgba(20,18,20,1)', 12, 60, 0.35);
    // Oil and damp patches shine.
    blotches(g, rng, 18, 'rgba(140,120,105,1)', 10, 50, 0.16, [[o, orm(0.25), 0.9]]);
    speckle(g, rng, 5000, ['#222', '#858085', '#6a625c'], 1, 2.5, 0.55);
    fill(h, '#888');
    speckle(h, rng, 3500, ['#444', '#ccc'], 1, 3, 0.7);
    return { normal: 1.4, scale: 4 };
  },
  snow: (g, h, rng, o) => {
    fill(g, '#e4ebf2');
    fill(o, orm(0.74));
    blotches(g, rng, 50, 'rgba(150,170,200,1)', 10, 55, 0.28, [[o, orm(0.42), 0.6]]);
    blotches(g, rng, 30, 'rgba(255,255,255,1)', 8, 40, 0.5, [[o, orm(0.9), 0.6]]);
    // Ice crystals glint.
    speckle(g, rng, 1500, ['#fff', '#b8c6da'], 1, 2, 0.7, [[o, orm(0.12), 0.9]]);
    fill(h, '#808080');
    blotches(h, rng, 40, 'rgba(255,255,255,1)', 10, 40, 0.5);
    blotches(h, rng, 40, 'rgba(0,0,0,1)', 10, 40, 0.35);
    return { normal: 2.2, scale: 4 };
  },
  cobble: (g, h, rng, o) => {
    cobbles(g, h, rng, o, '#a8956f', '#6f5f45');
    speckle(g, rng, 2000, ['#000', '#fff'], 1, 2, 0.18);
    blotches(g, rng, 20, 'rgba(110,85,50,1)', 20, 70, 0.25, [[o, orm(1), 0.5]]);
    return { normal: 2.6, scale: 2.6 };
  },
  stone: (g, h, rng, o) => {
    bricks(g, h, rng, o, '#b6a486', '#7d6e58', 5, 3, 2.5);
    speckle(g, rng, 2200, ['#000', '#fff'], 1, 2.4, 0.18);
    return { normal: 2, scale: 2 };
  },
  brick: (g, h, rng, o) => {
    bricks(g, h, rng, o, '#8a4a38', '#5f5650', 12, 6, 2);
    speckle(g, rng, 1800, ['#000', '#caa'], 1, 2.4, 0.22);
    blotches(g, rng, 20, 'rgba(30,20,18,1)', 14, 60, 0.3);
    return { normal: 2, scale: 2.4 };
  },
  plaster: (g, h, rng, o, base = '#d9c9a4') => {
    fill(g, base);
    fill(o, orm(0.94));
    blotches(g, rng, 40, 'rgba(120,95,60,1)', 12, 60, 0.18);
    blotches(g, rng, 20, 'rgba(255,248,230,1)', 10, 50, 0.3, [[o, orm(0.72), 0.5]]);
    speckle(g, rng, 1800, ['#7a6a4a', '#fff5dd'], 1, 2, 0.3);
    fill(h, '#999');
    blotches(h, rng, 60, 'rgba(255,255,255,1)', 4, 20, 0.3);
    blotches(h, rng, 60, 'rgba(0,0,0,1)', 4, 20, 0.2);
    return { normal: 1.2, scale: 3 };
  },
  plasterWarm: (g, h, rng, o) => painters.plaster(g, h, rng, o, '#c98f63'),
  roof: (g, h, rng, o) => {
    bricks(g, h, rng, o, '#8e5a44', '#4d352a', 8, 5, 2);
    return { normal: 2.5, scale: 2 };
  },
  metal: (g, h, rng, o) => {
    fill(g, '#6b7077');
    fill(h, '#777');
    fill(o, orm(0.55, 0.75));
    // Tread plate: the raised bars are worn bright.
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        for (const ctx of [g, h, o]) {
          ctx.save();
          ctx.translate(x * 32 + 16, y * 32 + 16);
          ctx.rotate((x + y) % 2 ? 0.78 : -0.78);
          ctx.fillStyle = ctx === g ? '#8b919a' : ctx === h ? '#eee' : BARE;
          ctx.fillRect(-11, -2.5, 22, 5);
          ctx.restore();
        }
      }
    }
    blotches(g, rng, 24, 'rgba(70,40,24,1)', 8, 40, 0.28, [[o, RUSTY, 0.8]]);
    speckle(g, rng, 900, ['#000', '#ccc'], 1, 2, 0.2);
    return { normal: 2, scale: 1.6 };
  },
  metalwall: (g, h, rng, o) => {
    ridges(g, h, rng, '#787e80', 16);
    fill(o, orm(0.44, 0.7));
    blotches(g, rng, 22, 'rgba(100,52,22,1)', 8, 44, 0.4, [[o, RUSTY, 0.95]]);
    speckle(g, rng, 500, ['#000', '#fff'], 1, 2, 0.18);
    return { normal: 2.2, scale: 2.6 };
  },
  hut: (g, h, rng, o) => {
    ridges(g, h, rng, '#b5532f', 10);
    fill(o, orm(0.55, 0.1));
    blotches(g, rng, 16, 'rgba(255,255,255,1)', 10, 40, 0.2, [[o, orm(0.85), 0.8]]);
    speckle(g, rng, 500, ['#000', '#fff'], 1, 2, 0.16, [[o, BARE, 0.5]]);
    return { normal: 1.6, scale: 2.4 };
  },
  rust: (g, h, rng, o) => {
    fill(g, '#6a3f2a');
    fill(o, orm(0.72, 0.45));
    blotches(g, rng, 70, 'rgba(150,80,30,1)', 6, 34, 0.45, [[o, RUSTY, 0.7]]);
    blotches(g, rng, 50, 'rgba(36,24,20,1)', 6, 40, 0.45, [[o, orm(0.38, 0.8), 0.7]]);
    speckle(g, rng, 3000, ['#201410', '#b5703a', '#777'], 1, 2.5, 0.35);
    fill(h, '#888');
    speckle(h, rng, 1400, ['#333', '#ddd'], 2, 4, 0.5);
    for (const ctx of [g, h, o]) {
      ctx.fillStyle = ctx === g ? '#3c271d' : ctx === h ? '#eee' : BARE;
      for (let i = 16; i < SIZE; i += 42) {
        for (const y of [10, SIZE - 10]) {
          ctx.beginPath();
          ctx.arc(i, y, 4, 0, 7);
          ctx.fill();
        }
      }
    }
    return { normal: 2, scale: 1.8 };
  },
  hazard: (g, h, rng, o) => {
    fill(g, '#d6a31c');
    fill(o, orm(0.45, 0.15));
    g.fillStyle = '#23201c';
    for (let i = -SIZE; i < SIZE * 2; i += 64) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 32, 0);
      g.lineTo(i + 32 - SIZE, SIZE);
      g.lineTo(i - SIZE, SIZE);
      g.fill();
    }
    speckle(g, rng, 1500, ['#000', '#654', '#fff'], 1, 3, 0.25, [[o, BARE, 0.4]]);
    blotches(g, rng, 14, 'rgba(60,35,20,1)', 8, 40, 0.35, [[o, RUSTY, 0.85]]);
    fill(h, '#888');
    return { normal: 0.5, scale: 1.4 };
  },
  wood: (g, h, rng, o) => {
    fill(g, '#9c713f');
    fill(h, '#888');
    fill(o, orm(0.82));
    for (let i = 0; i < 6; i++) {
      g.fillStyle = shade('#9c713f', rng.range(0.82, 1.15));
      g.fillRect(0, (i * SIZE) / 6, SIZE, SIZE / 6 - 2);
      o.fillStyle = orm(rng.range(0.62, 0.9));
      o.fillRect(0, (i * SIZE) / 6, SIZE, SIZE / 6 - 2);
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
    // Crate frame and brace, with steel nails.
    for (const ctx of [g, h, o]) {
      ctx.strokeStyle = ctx === g ? '#6d4a26' : ctx === h ? '#eee' : orm(0.7);
      ctx.lineWidth = 30;
      ctx.strokeRect(15, 15, SIZE - 30, SIZE - 30);
      ctx.lineWidth = 24;
      ctx.beginPath();
      ctx.moveTo(30, SIZE - 30);
      ctx.lineTo(SIZE - 30, 30);
      ctx.stroke();
      ctx.fillStyle = ctx === g ? '#333' : ctx === h ? '#fff' : BARE;
      for (const x of [14, SIZE - 14]) {
        for (const y of [14, SIZE - 14]) {
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, 7);
          ctx.fill();
        }
      }
    }
    return { normal: 2, fit: true };
  },
  crateMetal: (g, h, rng, o) => {
    const out = painters.wood(g, h, rng, o);
    g.globalCompositeOperation = 'color';
    fill(g, '#5c7468');
    g.globalCompositeOperation = 'source-over';
    fill(o, orm(0.42, 0.65));
    speckle(g, rng, 900, ['#000', '#fff'], 1, 2, 0.15, [[o, BARE, 0.6]]);
    blotches(o, rng, 14, RUSTY, 10, 40, 0.8);
    return out;
  },
  containerRed: (g, h, rng, o) => {
    containerPaint('#9b3a30')(g, h, rng, o);
    return { normal: 2.4, scale: 2.6 };
  },
  containerBlue: (g, h, rng, o) => {
    containerPaint('#2f5b86')(g, h, rng, o);
    return { normal: 2.4, scale: 2.6 };
  },
  containerGreen: (g, h, rng, o) => {
    containerPaint('#4c6e4a')(g, h, rng, o);
    return { normal: 2.4, scale: 2.6 };
  },
  containerOrange: (g, h, rng, o) => {
    containerPaint('#c06c22')(g, h, rng, o);
    return { normal: 2.4, scale: 2.6 };
  },
  barrel: (g, h, rng, o) => {
    containerPaint('#7b4630')(g, h, rng, o);
    return { normal: 1.2, scale: 1.1 };
  },
  tank: (g, h, rng, o) => {
    painters.concrete(g, h, rng, o);
    g.globalCompositeOperation = 'screen';
    fill(g, '#546674');
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#c4442f';
    g.fillRect(0, 96, SIZE, 24);
    fill(o, orm(0.38, 0.55));
    blotches(o, rng, 30, RUSTY, 10, 50, 0.7);
    return { normal: 0.6, scale: 3.4 };
  },
  rock: (g, h, rng, o) => {
    fill(g, '#8a8074');
    fill(o, orm(0.9));
    blotches(g, rng, 60, 'rgba(60,52,44,1)', 8, 44, 0.3);
    blotches(g, rng, 30, 'rgba(210,200,180,1)', 6, 30, 0.22);
    speckle(g, rng, 2000, ['#2c2822', '#cfc6b4'], 1, 2.4, 0.25);
    blotches(h, rng, 90, 'rgba(255,255,255,1)', 6, 34, 0.3);
    blotches(h, rng, 90, 'rgba(0,0,0,1)', 6, 34, 0.3);
    return { normal: 2.4, scale: 3.2 };
  },
  sand: (g, h, rng, o) => {
    fill(g, '#c2ab7c');
    fill(o, orm(0.96));
    blotches(g, rng, 40, 'rgba(140,112,70,1)', 12, 60, 0.18);
    speckle(g, rng, 3200, ['#6d5a38', '#f0dfb4'], 1, 2, 0.3);
    blotches(h, rng, 70, 'rgba(255,255,255,1)', 6, 24, 0.2);
    return { normal: 1.2, scale: 2.6 };
  },
  grass: (g, h, rng, o) => {
    fill(g, '#6a6e3e');
    fill(o, orm(0.95));
    blotches(g, rng, 50, 'rgba(48,62,24,1)', 10, 48, 0.35);
    blotches(g, rng, 30, 'rgba(140,122,80,1)', 10, 40, 0.3);
    speckle(g, rng, 3600, ['#2c3a14', '#a8a85c', '#7c6a44'], 1, 2.6, 0.45);
    speckle(h, rng, 2400, ['#fff', '#000'], 1, 3, 0.3);
    return { normal: 1.6, scale: 3.4 };
  },
  clay: (g, h, rng, o) => {
    painters.plaster(g, h, rng, o, '#b4673f');
    return { normal: 1, scale: 1.4 };
  },
};

// Average over a (2r+1) square that wraps, one axis at a time.
function boxBlur(src, size, r) {
  const pass = (from, stride, other) => {
    const out = new Float32Array(from.length);
    for (let line = 0; line < size; line++) {
      const base = line * other;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += from[base + ((i + size) % size) * stride];
      for (let i = 0; i < size; i++) {
        out[base + i * stride] = sum / (r * 2 + 1);
        sum += from[base + ((i + r + 1) % size) * stride] - from[base + ((i - r + size) % size) * stride];
      }
    }
    return out;
  };
  return pass(pass(src, 1, size), size, 1);
}

// Writes cavity occlusion, read from the height map, into the red channel.
function occlude(ormCanvas, heightCanvas, strength) {
  const size = heightCanvas.width;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < height.length; i++) height[i] = src[i * 4] / 255;
  const around = boxBlur(height, size, 5 * DETAIL);
  const g = ormCanvas.getContext('2d');
  const image = g.getImageData(0, 0, size, size);
  for (let i = 0; i < height.length; i++) {
    const cavity = Math.max(0, around[i] - height[i]);
    image.data[i * 4] = Math.max(70, 255 - cavity * strength * 420);
  }
  g.putImageData(image, 0, 0);
  return ormCanvas;
}

const tiled = (source, anisotropy = 4) => {
  const t = new THREE.CanvasTexture(source);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
};

export function material(name) {
  if (cache.has(name)) return cache.get(name);
  const rng = makeRng([...name].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7));
  const [c, g] = surfaceCanvas();
  const [hc, h] = surfaceCanvas();
  const [oc, o] = surfaceCanvas();
  fill(h, '#808080');
  fill(o, orm(0.9));
  const info = (painters[name] || painters.concrete)(g, h, rng, o);
  const map = tiled(c, 8);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = tiled(normalFrom(hc, info.normal));
  const packed = tiled(occlude(oc, hc, info.normal / 2));
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    aoMap: packed,
    roughnessMap: packed,
    metalnessMap: packed,
    roughness: 1,
    metalness: 1,
    vertexColors: true,
  });
  const result = { mat, scale: info.scale || 2, fit: !!info.fit };
  cache.set(name, result);
  return result;
}

// Small tiling detail shared by plain-coloured objects: scratched metal for
// guns and fittings, woven fabric for clothing.
const details = {};
export function wearMap() {
  if (details.wear) return details.wear;
  const [c, g] = canvas(128);
  const rng = makeRng(57);
  g.fillStyle = orm(0.8, 1);
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = orm(rng.range(0.6, 1), 1);
    g.globalAlpha = 0.5;
    g.fillRect(rng() * 128, rng() * 128, rng.range(2, 14), rng.range(2, 10));
  }
  g.globalAlpha = 0.8;
  g.strokeStyle = orm(0.35, 1);
  for (let i = 0; i < 70; i++) {
    const x = rng() * 128;
    const y = rng() * 128;
    g.lineWidth = rng.range(0.4, 1.2);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + rng.range(-22, 22), y + rng.range(-6, 6));
    g.stroke();
  }
  return (details.wear = tiled(c));
}

export function fabricNormal() {
  if (details.fabric) return details.fabric;
  const [c, g] = canvas(128);
  const rng = makeRng(23);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 4) {
    for (let x = 0; x < 128; x += 4) {
      const v = (x / 4 + y / 4) % 2 ? 170 : 90;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, y, 3, 3);
    }
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = rng.chance(0.5) ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)';
    g.fillRect(rng() * 128, rng() * 128, rng.range(8, 30), rng.range(3, 12));
  }
  return (details.fabric = tiled(normalFrom(c, 0.7)));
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
