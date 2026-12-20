import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { convertDistImages, encoderKey } from '../scripts/lib/web-images.mjs';
import { pngSize, webpSize, isWebp } from '../scripts/lib/image-size.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'web-images-'));

function raw(width, height, channels, pixel) {
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * channels);
  return sharp(data, { raw: { width, height, channels } });
}

// One grayscale, one coloured and one half-transparent PNG, named by content hash like public/images.
async function samplePngs() {
  const pngs = {
    gray: await raw(37, 23, 1, (x, y) => [(x * 7 + y * 3) % 256]).png().toBuffer(),
    rgb: await raw(41, 29, 3, (x, y) => [x * 6, y * 8, 255 - x * 6]).png().toBuffer(),
    // Left half fully transparent red, right half opaque dark blue.
    alpha: await raw(30, 20, 4, x => (x < 15 ? [255, 0, 0, 0] : [10, 20, 120, 255])).png().toBuffer(),
  };
  return Object.fromEntries(Object.entries(pngs).map(([k, png]) => [k, { png, sha: sha(png) }]));
}

function writeDist(samples) {
  const dist = path.join(tmp(), 'dist');
  fs.mkdirSync(path.join(dist, 'images'), { recursive: true });
  for (const { png, sha } of Object.values(samples)) fs.writeFileSync(path.join(dist, 'images', sha + '.png'), png);
  return dist;
}

test('convertDistImages replaces each PNG with a same-size grey WebP on white', async () => {
  const samples = await samplePngs(), dist = writeDist(samples), cacheDir = tmp();
  const stats = await convertDistImages(dist, { cacheDir, concurrency: 2 });

  const files = fs.readdirSync(path.join(dist, 'images')).sort();
  assert.deepEqual(files, Object.values(samples).map(s => s.sha + '.webp').sort());
  const webps = Object.fromEntries(Object.entries(samples).map(([k, s]) => [k, fs.readFileSync(path.join(dist, 'images', s.sha + '.webp'))]));
  assert.deepEqual(stats, {
    images: 3, encoded: 3, cached: 0,
    png_bytes: Object.values(samples).reduce((n, s) => n + s.png.length, 0),
    webp_bytes: Object.values(webps).reduce((n, w) => n + w.length, 0),
  });

  for (const [k, { png }] of Object.entries(samples)) {
    assert(isWebp(webps[k]), k);
    assert.deepEqual(webpSize(webps[k]), pngSize(png), k);
    const { data, info } = await sharp(webps[k]).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 3, `${k}: no alpha channel`);
    // Lossy WebP stores neutral chroma for grey input; the decoder's YUV→RGB rounding may differ by 1.
    for (let i = 0; i < data.length; i += 3) {
      assert(Math.abs(data[i] - data[i + 1]) <= 1 && Math.abs(data[i + 1] - data[i + 2]) <= 1, `${k}: pixel ${i / 3} is not grey`);
    }
    if (k === 'alpha') {
      for (let y = 2; y < 18; y++) for (let x = 2; x < 12; x++) assert(data[(y * 30 + x) * 3] >= 250, `transparent pixel ${x},${y} not white`);
      assert(data[(10 * 30 + 25) * 3] < 100, 'opaque blue stays dark');
    }
  }

  // A second build reuses the cache and yields identical bytes.
  const again = writeDist(samples);
  const cachedStats = await convertDistImages(again, { cacheDir });
  assert.equal(cachedStats.encoded, 0);
  assert.equal(cachedStats.cached, 3);
  for (const s of Object.values(samples)) {
    assert.deepEqual(fs.readFileSync(path.join(again, 'images', s.sha + '.webp')), fs.readFileSync(path.join(dist, 'images', s.sha + '.webp')));
  }
  assert.deepEqual(fs.readdirSync(path.join(cacheDir, encoderKey())).sort(), Object.values(samples).map(s => s.sha + '.webp').sort());

  // A damaged cache entry is encoded again instead of being published.
  fs.writeFileSync(path.join(cacheDir, encoderKey(), samples.rgb.sha + '.webp'), 'not a webp');
  const repaired = await convertDistImages(writeDist(samples), { cacheDir });
  assert.deepEqual([repaired.encoded, repaired.cached], [1, 2]);
});

test('convertDistImages rejects unexpected names and content that differs from its hash', async () => {
  const samples = await samplePngs();
  const badName = writeDist(samples);
  fs.writeFileSync(path.join(badName, 'images', 'figure.png'), samples.gray.png);
  await assert.rejects(convertDistImages(badName, { cacheDir: tmp() }), /Unexpected files/);

  const badHash = writeDist(samples);
  fs.writeFileSync(path.join(badHash, 'images', samples.gray.sha + '.png'), samples.rgb.png);
  await assert.rejects(convertDistImages(badHash, { cacheDir: tmp() }), /differs from its name/);
});

// check-public in dist mode, against a one-paper projection cut from the real public data
// (the paper with the fewest figures, to keep the encoding quick).
async function onePaperProjection(ext) {
  const catalog = JSON.parse(fs.readFileSync('public/data/catalog.json', 'utf8'));
  const index = JSON.parse(fs.readFileSync('public/data/questions-index.json', 'utf8'));
  const figures = blocks => blocks.flatMap(b => (b.type === 'figure' ? [b] : b.type === 'table' ? b.rows.flat().flatMap(figures) : []));
  const papers = catalog.papers.map(paper => {
    const doc = JSON.parse(fs.readFileSync(`public/data/papers/${paper.paper_id}.json`, 'utf8'));
    const figs = doc.questions.flatMap(q => [q.body, ...q.choices, q.answer.body, q.ai_reference?.body || []].flatMap(figures));
    return { paper, doc, srcs: [...new Set(figs.map(f => f.src))] };
  }).filter(p => p.srcs.length >= 2).sort((a, b) => a.srcs.length - b.srcs.length);
  assert(papers.length, 'No paper with figures in public/');
  const { paper, doc, srcs } = papers[0];
  const root = tmp(), pub = path.join(root, 'public');
  fs.mkdirSync(path.join(pub, 'data', 'papers'), { recursive: true });
  fs.mkdirSync(path.join(pub, 'images'));
  const count = status => doc.questions.filter(q => q.answer_status === status).length;
  const collection = { ...catalog.collections.find(c => c.collection_id === paper.collection_id),
    paper_count: 1, question_count: doc.questions.length, source_answer_count: count('source'),
    explicitly_missing_answer_count: count('missing'), answer_not_ingested_count: count('not_ingested') };
  const write = (rel, value) => fs.writeFileSync(path.join(pub, rel), JSON.stringify(value));
  write('data/catalog.json', { ...catalog, papers: [paper], collections: [collection],
    source_releases: { [paper.collection_id]: catalog.source_releases[paper.collection_id] } });
  write('data/questions-index.json', { ...index, questions: index.questions.filter(q => q.paper_id === paper.paper_id) });
  const paths = new Map();
  for (const src of srcs) {
    const input = fs.readFileSync(path.join('public', src));
    const content = src.endsWith(ext) ? input : ext === '.jpg'
      ? await sharp(input).flatten({background:'#fff'}).toColourspace('b-w').jpeg({quality:75,mozjpeg:true}).toBuffer()
      : await sharp(input).png().toBuffer();
    const rel = 'images/' + sha(content) + ext;
    paths.set(src,rel);
    fs.writeFileSync(path.join(pub, rel), content);
  }
  fs.writeFileSync(path.join(pub, 'data', 'papers', paper.paper_id + '.json'),
    JSON.stringify(doc, (key,v) => key === 'src' ? paths.get(v) : v));
  return { root, pub, srcs: [...new Set(paths.values())] };
}

const checkPublic = dir => spawnSync(process.execPath, ['scripts/check-public.mjs', dir], { encoding: 'utf8' });

test('check-public dist mode ties every WebP to its verified PNG', async () => {
  const { root, pub, srcs } = await onePaperProjection('.png');
  const publicCheck = checkPublic(pub);
  assert.equal(publicCheck.status, 0, publicCheck.stderr);

  const dist = path.join(root, 'dist');
  const fresh = async () => {
    fs.rmSync(dist, { recursive: true, force: true });
    fs.cpSync(pub, dist, { recursive: true });
    await convertDistImages(dist, { cacheDir: path.join(root, 'cache') });
  };
  const fails = (pattern, label) => {
    const r = checkPublic(dist);
    assert.notEqual(r.status, 0, `${label} should fail`);
    assert.match(r.stderr, pattern, label);
  };
  const webp = src => path.join(dist, src.replace(/\.png$/, '.webp'));

  await fresh();
  const ok = checkPublic(dist);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).images, srcs.length);

  fs.rmSync(webp(srcs[0]));
  fails(/ENOENT/, 'missing WebP');

  await fresh();
  fs.copyFileSync(webp(srcs[0]), path.join(dist, 'images', 'f'.repeat(64) + '.webp'));
  fails(/deepStrictEqual|Expected values/, 'extra file');

  await fresh();
  fs.copyFileSync(path.join(pub, srcs[0]), path.join(dist, srcs[0]));
  fails(/PNG left in dist\/images/, 'leftover PNG');

  await fresh();
  fs.writeFileSync(webp(srcs[0]), await sharp({ create: { width: 3, height: 2, channels: 3, background: '#fff' } }).webp().toBuffer());
  fails(/Published image size/, 'size mismatch');

  await fresh();
  fs.copyFileSync(path.join(pub, srcs[0]), webp(srcs[0]));
  fails(/Not a WebP/, 'PNG bytes under a .webp name');

  await fresh();
  fs.rmSync(path.join(pub, srcs[0]));
  fails(/ENOENT/, 'WebP without its public PNG');
});

test('JPEGs are published byte-for-byte and both build and dist reject replacement bytes', async () => {
  const { root, pub, srcs } = await onePaperProjection('.jpg');
  const dist = path.join(root, 'dist');
  fs.cpSync(pub, dist, {recursive:true});
  const stats = await convertDistImages(dist, { cacheDir: path.join(root,'cache') });
  assert.equal(stats.encoded,0);
  assert(stats.jpeg_bytes > 0);
  const ok = checkPublic(dist);
  assert.equal(ok.status,0,ok.stderr);
  for (const src of srcs) assert.deepEqual(fs.readFileSync(path.join(pub,src)),fs.readFileSync(path.join(dist,src)));
  fs.copyFileSync(path.join(pub,srcs[1]),path.join(dist,srcs[0]));
  assert.match(checkPublic(dist).stderr,/Published JPEG bytes changed/);
  await assert.rejects(convertDistImages(dist, {cacheDir:tmp()}),/differs from its name/);
});
