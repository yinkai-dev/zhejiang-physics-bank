// Pixel dimensions read straight from PNG / WebP headers, without decoding.
// Shared by the build-time WebP conversion and the dist check.

const ascii = (buf, start, end) => buf.toString('latin1', start, end);

export function pngSize(buf) {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || ascii(buf, 12, 16) !== 'IHDR') throw Error('Not a PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export const isWebp = buf => buf.length >= 16 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP';

// The first chunk after the RIFF header carries the size: VP8 (lossy), VP8L (lossless) or VP8X (extended).
export function webpSize(buf) {
  if (!isWebp(buf) || buf.length < 30) throw Error('Not a WebP');
  const chunk = ascii(buf, 12, 16);
  if (chunk === 'VP8 ') {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) throw Error('Bad VP8 start code');
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (buf[20] !== 0x2f) throw Error('Bad VP8L signature');
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  throw Error('Unknown WebP chunk ' + JSON.stringify(chunk));
}
