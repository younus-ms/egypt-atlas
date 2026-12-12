#!/usr/bin/env node
/**
 * bundle.mjs — writes dist/egypt-atlas.html: one self-contained file with the
 * CSS, the JavaScript and every data file inlined, so the atlas opens by
 * double-clicking, with no server and no network.
 *
 * Usage:  node scripts/bundle.mjs
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DATA = join(ROOT, 'data');
const DIST = join(ROOT, 'dist');

const JS_FILES = ['i18n.js', 'geo.js', 'charts.js', 'map.js', 'ui.js', 'app.js'];
const DATA_FILES = [
  'governorates.json', 'governorates.geojson', 'cities.json', 'airports.json',
  'ports.json', 'power-plants.json', 'sites.json', 'rivers.json',
  'national.json', 'sources.json',
];

const read = (p) => readFile(p, 'utf8');

async function main() {
  await mkdir(DIST, { recursive: true });

  const html = await read(join(SRC, 'index.html'));
  const css = await read(join(SRC, 'css', 'app.css'));

  const js = [];
  for (const f of JS_FILES) js.push(`/* ---- ${f} ---- */\n` + (await read(join(SRC, 'js', f))));

  const data = {};
  for (const f of DATA_FILES) data[f] = JSON.parse(await read(join(DATA, f)));

  let out = html
    .replace('<link rel="stylesheet" href="css/app.css">', `<style>\n${css}\n</style>`);

  const scripts = JS_FILES.map((f) => `<script src="js/${f}"></script>`).join('\n');
  if (!out.includes(scripts)) throw new Error('script tags in index.html did not match the expected list');

  out = out.replace(scripts,
    `<script>window.__ATLAS_DATA__ = ${JSON.stringify(data)};</script>\n<script>\n${js.join('\n\n')}\n</script>`);

  const file = join(DIST, 'egypt-atlas.html');
  await writeFile(file, out);
  const kb = (Buffer.byteLength(out) / 1024).toFixed(0);
  console.log(`wrote ${file} (${kb} KB, self-contained)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
