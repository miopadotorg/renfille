// Bundles the game into public/index.html, next to the photographed assets. The
// page also runs on its own from disk, with painted textures instead.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (p) => readFile(new URL(p, root), 'utf8');

const bundle = async (entry, define = {}) => {
  const out = await build({
    entryPoints: [new URL(entry, root).pathname],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2022'],
    legalComments: 'none',
    define,
    write: false,
  });
  return out.outputFiles[0].text;
};

// The worker threads' code travels inside the page as a string.
const worker = await bundle('src/client/worker.js');
const js = await bundle('src/client/main.js', { __WORKER__: JSON.stringify(worker) });

const license = (await read('node_modules/three/LICENSE')).trim().replace(/\*\//g, '* /');
const code = `/*! Includes three.js (https://threejs.org)\n${license}\n*/\n${js}`.replace(/<\/script/gi, '<\\/script');
// The two typefaces travel inside the page too, so it also reads right offline.
const FACES = [['Barlow', 'barlow', [400, 600]], ['Barlow Condensed', 'barlow-condensed', [600, 700, 800]]];
const fonts = [];
for (const [family, name, weights] of FACES) {
  for (const weight of weights) {
    const file = await readFile(new URL(`node_modules/@fontsource/${name}/files/${name}-latin-${weight}-normal.woff2`, root));
    fonts.push(`@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${file.toString('base64')}) format('woff2')}`);
  }
}
const notice = (await read('node_modules/@fontsource/barlow/LICENSE')).trim().replace(/\*\//g, '* /');
const css = `/*! Barlow typefaces\n${notice}\n*/\n${fonts.join('')}\n${await read('src/client/style.css')}`;
const html = (await read('src/client/template.html'))
  .replace('/*CSS*/', () => css)
  .replace('/*BUNDLE*/', () => code);

const out = process.argv[2] ? process.argv[2] : new URL('public/index.html', root);
await writeFile(out, html);
console.log(`built ${out} (${(html.length / 1024).toFixed(0)} KB)`);
