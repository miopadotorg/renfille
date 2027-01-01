// Bundles the game into one self-contained index.html that runs from disk or
// from any static host.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (p) => readFile(new URL(p, root), 'utf8');

const js = await build({
  entryPoints: [new URL('src/client/main.js', root).pathname],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  legalComments: 'none',
  write: false,
});

const license = (await read('node_modules/three/LICENSE')).trim().replace(/\*\//g, '* /');
const code = `/*! Includes three.js (https://threejs.org)\n${license}\n*/\n${js.outputFiles[0].text}`.replace(/<\/script/gi, '<\\/script');
const css = await read('src/client/style.css');
const html = (await read('src/client/template.html'))
  .replace('/*CSS*/', () => css)
  .replace('/*BUNDLE*/', () => code);

const out = process.argv[2] ? process.argv[2] : new URL('index.html', root);
await writeFile(out, html);
console.log(`built ${out} (${(html.length / 1024).toFixed(0)} KB)`);
