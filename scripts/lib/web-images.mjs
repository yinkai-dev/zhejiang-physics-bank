// JPEG is already encoded by ingestion. Only legacy releases need derived copies: dist/images/<sha>.png → dist/images/<sha>.webp.
// Never transcode JPEG: the release, web and PDF must use identical bytes.
import fs from 'node:fs';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { pngSize, webpSize, jpegSize } from './image-size.mjs';

export const WEB_IMAGE_QUALITY = 80;
export const WEB_IMAGE_EFFORT = 6;
export const WEB_IMAGE_GRAYSCALE = true;

const ASSET_NAME = /^[a-f0-9]{64}\.(?:png|jpg)$/;

// Cache subdirectory name; a different encoder build or parameter set starts a fresh one.
export function encoderKey() {
  return [
    `sharp-${sharp.versions.sharp}`, `webp-${sharp.versions.webp}`,
    WEB_IMAGE_GRAYSCALE ? 'gray' : 'color', `q${WEB_IMAGE_QUALITY}`, `e${WEB_IMAGE_EFFORT}`,
  ].join('_');
}

export function encodeWebImage(png) {
  let image = sharp(png).flatten({ background: '#ffffff' });
  if (WEB_IMAGE_GRAYSCALE) image = image.grayscale();
  return image.webp({ quality: WEB_IMAGE_QUALITY, effort: WEB_IMAGE_EFFORT }).toBuffer();
}

const sameSize = (a, b) => a.width === b.width && a.height === b.height;

async function readCached(file, size) {
  let webp;
  try { webp = await readFile(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try { return sameSize(webpSize(webp), size) ? webp : null; } catch { return null; }
}

export async function convertDistImages(distDir, { cacheDir, concurrency = os.availableParallelism() }) {
  const imageDir = path.join(distDir, 'images');
  const names = fs.readdirSync(imageDir).sort();
  const invalid = names.filter(n => !ASSET_NAME.test(n));
  if (invalid.length) throw Error(`Unexpected files in ${imageDir}: ${invalid.slice(0, 5).join(', ')}`);
  const cache = path.join(cacheDir, encoderKey());
  fs.mkdirSync(cache, { recursive: true });
  const stats = { images: names.length, png_bytes: 0, webp_bytes: 0, encoded: 0, cached: 0 };

  // Asynchronous I/O throughout: freshly copied files are slow to open on Windows (on-access
  // scanning), and overlapping the reads cuts a cached rebuild several times over.
  async function convert(name) {
    const sha = name.slice(0, 64), source = path.join(imageDir, name);
    const png = await readFile(source);
    if (createHash('sha256').update(png).digest('hex') !== sha) throw Error('Image content differs from its name: ' + name);
    if (name.endsWith('.jpg')) {
      jpegSize(png);
      stats.jpeg_bytes = (stats.jpeg_bytes || 0) + png.length;
      return;
    }
    const size = pngSize(png), cached = path.join(cache, sha + '.webp');
    let webp = await readCached(cached, size);
    if (webp) stats.cached++;
    else {
      webp = await encodeWebImage(png);
      const got = webpSize(webp);
      if (!sameSize(got, size)) throw Error(`WebP is ${got.width}x${got.height}, PNG is ${size.width}x${size.height}: ${name}`);
      // Write then rename, so an interrupted or parallel build never leaves a partial cache entry.
      const tmp = `${cached}.${process.pid}-${stats.encoded}-${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile(tmp, webp);
      await rename(tmp, cached);
      stats.encoded++;
    }
    await writeFile(path.join(imageDir, sha + '.webp'), webp);
    await rm(source);
    stats.png_bytes += png.length;
    stats.webp_bytes += webp.length;
  }

  let next = 0, failure = null;
  async function worker() {
    while (!failure && next < names.length) {
      try { await convert(names[next++]); } catch (error) { failure ??= error; }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, names.length)) }, worker));
  if (failure) throw failure;
  return stats;
}
