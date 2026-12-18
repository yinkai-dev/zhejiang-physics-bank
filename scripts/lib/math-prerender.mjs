// Build-time formula rendering. Every formula in public/data is rendered once with the same MathJax
// version, TeX packages and SVG output the page uses, and written as
//   client/math/glyphs.<hash>.json            MathJax's SVG stylesheet and the glyph paths the formulas use
//   client/math/<paper_id>.<h>.<key>.json      that paper's formulas in the packed form of src/math-markup.mjs
// where <h> is the paper's data hash from the client catalog and <key> identifies the renderer, so every
// name is content-addressed. The page inserts these directly and only loads MathJax for anything missing.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { packMath } from '../../src/math-markup.mjs';
import { paperHash } from './client-data.mjs';

const require = createRequire(import.meta.url);
const sha = data => createHash('sha256').update(data).digest('hex');

// Same components and TeX packages as the page's MathJax (tex-svg-full with noerrors/noundefined, see
// src/render.ts); the glyphs go into one shared cache instead of being repeated in every formula.
export const MATH_CONFIG = {
  loader: { load: ['input/tex-full', 'output/svg', 'a11y/assistive-mml'] },
  startup: { typeset: false },
  tex: { packages: { '[+]': ['noerrors', 'noundefined'] } },
  svg: { fontCache: 'global' },
};
// Only text MathJax has no glyphs for (Chinese inside \text{}) depends on these: its size is em/ex of the
// formula font, here 18px Times New Roman as on the page. Every other part of the output is metric-free.
export const MATH_METRICS = { display: false, em: 18, ex: 8.05 };
// MathJax fills defaults into the objects it is given, so the key is taken from this snapshot and
// MathJax only ever sees copies.
const SETTINGS = JSON.stringify({ MATH_CONFIG, MATH_METRICS });

const FORMAT = 1;

export function rendererKey() {
  const mathjax = JSON.parse(fs.readFileSync(require.resolve('mathjax/package.json'), 'utf8')).version;
  const markup = fs.readFileSync(new URL('../../src/math-markup.mjs', import.meta.url));
  return sha(JSON.stringify({ FORMAT, mathjax, SETTINGS, markup: sha(markup) })).slice(0, 10);
}

export function collectFormulas(value, out = new Set()) {
  if (value && typeof value === 'object') {
    if (value.type === 'math' && typeof value.value === 'string') out.add(value.value);
    for (const child of Object.values(value)) collectFormulas(child, out);
  }
  return out;
}

function readCache(file) {
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { css: c.css, formulas: new Map(Object.entries(c.formulas)), glyphs: new Map(Object.entries(c.glyphs)) };
  } catch {
    return { css: null, formulas: new Map(), glyphs: new Map() };
  }
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

let renderer;
async function getRenderer() {
  renderer ??= require('mathjax/es5/node-main.js').init(JSON.parse(SETTINGS).MATH_CONFIG);
  return renderer;
}

/**
 * Renders the formulas of `${root}/data` into `${root}/client/math/` (after writeClientData has reset
 * `${root}/client`) and returns the manifest entry the page needs.
 */
export async function writeMathData(root = 'public', { cacheDir }) {
  const key = rendererKey();
  const cacheFile = path.join(cacheDir, key + '.json');
  const cache = readCache(cacheFile);
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8'));
  const papers = catalog.papers.map(p => {
    const bytes = fs.readFileSync(path.join(root, 'data/papers', p.paper_id + '.json'));
    return { id: p.paper_id, h: paperHash(bytes), formulas: [...collectFormulas(JSON.parse(bytes).questions)] };
  });

  let rendered = 0;
  const pending = [...new Set(papers.flatMap(p => p.formulas))].filter(tex => !cache.formulas.has(tex));
  if (pending.length || !cache.css) {
    const math = await getRenderer();
    const adaptor = math.startup.adaptor;
    cache.css = adaptor.textContent(math.svgStylesheet());
    for (const tex of pending) {
      cache.formulas.set(tex, packMath(adaptor.outerHTML(math.tex2svg(tex, { ...JSON.parse(SETTINGS).MATH_METRICS }))));
      rendered++;
    }
    for (const node of adaptor.childNodes(math.startup.output.fontCache.getCache())) {
      cache.glyphs.set(adaptor.getAttribute(node, 'id'), adaptor.outerHTML(node));
    }
    writeAtomic(cacheFile, JSON.stringify({ css: cache.css, formulas: Object.fromEntries(cache.formulas), glyphs: Object.fromEntries(cache.glyphs) }));
    // Caches of earlier renderer settings can never be read again.
    for (const name of fs.readdirSync(cacheDir)) if (/^[0-9a-f]{10}\.json$/.test(name) && name !== key + '.json') fs.rmSync(path.join(cacheDir, name));
  }

  const dir = path.join(root, 'client', 'math');
  fs.mkdirSync(dir, { recursive: true });
  const used = new Set();
  let packed = 0, fallback = 0;
  for (const p of papers) {
    const f = {};
    for (const tex of p.formulas) {
      const entry = cache.formulas.get(tex);
      if (!entry) { fallback++; continue; }
      f[tex] = entry;
      packed++;
      for (const [, id] of entry[4].matchAll(/xlink:href="#([^"]+)"/g)) used.add(id);
    }
    fs.writeFileSync(path.join(dir, `${p.id}.${p.h}.${key}.json`), JSON.stringify({ f }));
  }
  const missing = [...used].filter(id => !cache.glyphs.has(id));
  if (missing.length) throw Error(`Formula glyphs missing from the render cache: ${missing.slice(0, 5).join(', ')}; delete ${cacheFile} and rebuild`);
  const glyphs = JSON.stringify({ css: cache.css, glyphs: [...used].sort().map(id => cache.glyphs.get(id)) });
  const glyphFile = `client/math/glyphs.${sha(glyphs).slice(0, 12)}.json`;
  fs.writeFileSync(path.join(root, glyphFile), glyphs);
  return { manifest: { key, glyphs: glyphFile }, stats: { papers: papers.length, formulas: packed, fallback, rendered, glyphs: used.size } };
}

