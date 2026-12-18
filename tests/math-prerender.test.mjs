import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { packMath, mathHTML, stripCharData } from '../src/math-markup.mjs';
import { MATH_CONFIG, MATH_METRICS, writeMathData, rendererKey } from '../scripts/lib/math-prerender.mjs';
import { paperHash } from '../scripts/lib/client-data.mjs';

const require = createRequire(import.meta.url);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'math-prerender-'));
const SAMPLES = [
  'x', '\\frac{1}{2}mv^{2}', 'F_{\\text{安}}=BIL', '\\sqrt{\\frac{2h}{g}}', 'v_{\\text{共}}=0.8\\,\\mathrm{m/s}',
  '\\left(\\frac{a}{b}\\right)^{2}', '\\overrightarrow{AB}', '\\Delta \\varphi \\leq 30^{\\circ}', 'E_{k}=\\frac{1}{2}m{v}_{0}^{2}\\quad \\overline{v}',
];

test('packed formulas rebuild exactly the markup MathJax produced', async () => {
  const math = await require('mathjax/es5/node-main.js').init(structuredClone(MATH_CONFIG));
  for (const tex of SAMPLES) {
    const html = math.startup.adaptor.outerHTML(math.tex2svg(tex, { ...MATH_METRICS }));
    const packed = packMath(html);
    assert(packed, `not packed: ${tex}`);
    assert.equal(mathHTML(packed), stripCharData(html), tex);
    assert.match(packed[5], /<mi|<mn|<mo|<mtext/, `assistive MathML kept: ${tex}`);
  }
  const broken = math.startup.adaptor.outerHTML(math.tex2svg('\\frac{1}{', { ...MATH_METRICS }));
  assert.equal(packMath(broken), null, 'errors are left to MathJax on the page');
});

test('writeMathData writes content-addressed per-paper files and reuses its cache', async () => {
  const root = tmp(), pub = path.join(root, 'public'), cacheDir = path.join(root, 'cache');
  fs.mkdirSync(path.join(pub, 'data', 'papers'), { recursive: true });
  const m = value => ({ type: 'math', value });
  const paper = { questions: [
    { id: 'p1-q1', body: [m(SAMPLES[1]), { type: 'text', value: '，' }, m(SAMPLES[2])], choices: [], answer: { body: [m(SAMPLES[1])] } },
    { id: 'p1-q2', body: [{ type: 'table', rows: [[[m(SAMPLES[3])], [m('\\frac{1}{')]]] }], choices: [[m(SAMPLES[0])]], answer: { body: [] } },
  ] };
  const bytes = Buffer.from(JSON.stringify(paper));
  fs.writeFileSync(path.join(pub, 'data', 'papers', 'p1.json'), bytes);
  fs.writeFileSync(path.join(pub, 'data', 'catalog.json'), JSON.stringify({ papers: [{ paper_id: 'p1' }] }));

  const first = await writeMathData(pub, { cacheDir });
  assert.equal(first.manifest.key, rendererKey());
  assert.deepEqual({ ...first.stats, glyphs: 0 }, { papers: 1, formulas: 4, fallback: 1, rendered: 5, glyphs: 0 });

  const file = path.join(pub, 'client', 'math', `p1.${paperHash(bytes)}.${first.manifest.key}.json`);
  const { f } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(f).sort(), [SAMPLES[0], SAMPLES[1], SAMPLES[2], SAMPLES[3]].sort());

  const glyphs = JSON.parse(fs.readFileSync(path.join(pub, first.manifest.glyphs), 'utf8'));
  assert.match(glyphs.css, /mjx-container\[jax="SVG"\]/);
  const defined = new Set(glyphs.glyphs.map(g => /id="([^"]+)"/.exec(g)[1]));
  const referenced = new Set(Object.values(f).flatMap(p => [...p[4].matchAll(/xlink:href="#([^"]+)"/g)].map(x => x[1])));
  assert.deepEqual([...defined].sort(), [...referenced].sort());
  assert.equal(first.stats.glyphs, defined.size);

  fs.rmSync(path.join(pub, 'client'), { recursive: true });
  const second = await writeMathData(pub, { cacheDir });
  assert.equal(second.stats.rendered, 0);
  assert.deepEqual(second.manifest, first.manifest);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).f, f);
});
