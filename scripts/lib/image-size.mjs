// Pixel dimensions read straight from JPEG, PNG and WebP headers, without decoding.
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

// JPEG Q75 can be progressive (SOF2). Skip APP/COM data by segment length.
export function jpegSize(buf) {
  if (buf.length < 12 || buf.readUInt16BE(0) !== 0xffd8 ||
      buf.readUInt16BE(buf.length - 2) !== 0xffd9) throw Error('Not a JPEG');
  let pos = 2;
  while (pos < buf.length - 4) {
    if (buf[pos++] !== 255) break;
    while (buf[pos] === 255) pos++;
    const marker = buf[pos++];
    if (marker === 0xda || marker === 0xd9 || pos + 2 > buf.length) break;
    const size = buf.readUInt16BE(pos);
    if (size < 2 || pos + size > buf.length) break;
    if (marker === 0xc0 || marker === 0xc2) {
      if (size !== 11 || buf[pos + 2] !== 8 || buf[pos + 7] !== 1) throw Error('Expected grayscale JPEG');
      const width = buf.readUInt16BE(pos + 5), height = buf.readUInt16BE(pos + 3);
      if (!width || !height) break;
      return { width, height };
    }
    pos += size;
  }
  throw Error('Invalid JPEG frame');
}

export function figureSize(src, data) {
  if (src.endsWith('.jpg')) return jpegSize(data);
  if (src.endsWith('.png')) return pngSize(data);
  throw Error('Unexpected figure extension');
}
