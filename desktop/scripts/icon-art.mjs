import zlib from 'node:zlib';

/**
 * The Offpeak mark: a crescent moon with one star. The same geometry as assets/icon.svg and assets/tray.svg,
 * rasterized here (4x4 supersampling) so PNG and ICO files can be regenerated without extra tools.
 * Coordinates are fractions of the image size.
 */
export const app = {
  background: { inset: 0.06, radius: 0.2, color: [0x15, 0x18, 0x1d] },
  moon: { cx: 0.5, cy: 0.52, r: 0.3, cutX: 0.62, cutY: 0.41, cutR: 0.25 },
  star: { cx: 0.71, cy: 0.3, r: 0.035 },
  color: [0xf2, 0xf2, 0xf2],
};
export const tray = {
  moon: { cx: 0.47, cy: 0.53, r: 0.42, cutX: 0.66, cutY: 0.38, cutR: 0.35 },
  star: { cx: 0.82, cy: 0.18, r: 0.08 },
};

const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
function inRoundRect(x, y, inset, radius) {
  const lo = inset, hi = 1 - inset;
  if (x < lo || x > hi || y < lo || y > hi) return false;
  const nx = Math.min(Math.max(x, lo + radius), hi - radius), ny = Math.min(Math.max(y, lo + radius), hi - radius);
  return (x - nx) ** 2 + (y - ny) ** 2 <= radius * radius;
}
const inMark = (x, y, { moon, star }) => inCircle(x, y, moon.cx, moon.cy, moon.r) && !inCircle(x, y, moon.cutX, moon.cutY, moon.cutR)
  || inCircle(x, y, star.cx, star.cy, star.r);

/** Coverage in [0,1] of a predicate over a pixel, 4x4 samples. */
function coverage(px, py, size, test) {
  let hits = 0;
  for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
    if (test((px + (sx + 0.5) / 4) / size, (py + (sy + 0.5) / 4) / size)) hits++;
  }
  return hits / 16;
}

/** RGBA pixels of the app icon. */
export function renderApp(size) {
  const out = Buffer.alloc(size * size * 4);
  const { background: bg } = app;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const back = coverage(x, y, size, (u, v) => inRoundRect(u, v, bg.inset, bg.radius));
    const mark = coverage(x, y, size, (u, v) => inRoundRect(u, v, bg.inset, bg.radius) && inMark(u, v, app));
    const i = (y * size + x) * 4;
    const a = back;
    // Mark over background, both inside the rounded square; premultiply then normalize by the square's alpha.
    for (let c = 0; c < 3; c++) out[i + c] = a ? Math.round((app.color[c] * mark + bg.color[c] * (a - mark)) / a) : 0;
    out[i + 3] = Math.round(a * 255);
  }
  return out;
}

/** RGBA pixels of a monochrome tray icon in one color. */
export function renderTray(size, color) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = coverage(x, y, size, (u, v) => inMark(u, v, tray));
    const i = (y * size + x) * 4;
    out[i] = color[0]; out[i + 1] = color[1]; out[i + 2] = color[2]; out[i + 3] = Math.round(a * 255);
  }
  return out;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, crc]);
}

/** 8-bit RGBA PNG, filter 0 on every row. */
export function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Decode a PNG written by encodePng (for tests). */
export function decodePng(png) {
  let pos = 8, size = 0;
  const data = [];
  while (pos < png.length) {
    const length = png.readUInt32BE(pos), type = png.toString('ascii', pos + 4, pos + 8), body = png.subarray(pos + 8, pos + 8 + length);
    if (crc32(png.subarray(pos + 4, pos + 8 + length)) !== png.readUInt32BE(pos + 8 + length)) throw new Error('Bad PNG CRC');
    if (type === 'IHDR') {
      size = body.readUInt32BE(0);
      if (body.readUInt32BE(4) !== size || body[8] !== 8 || body[9] !== 6) throw new Error('Unexpected PNG format');
    }
    if (type === 'IDAT') data.push(body);
    pos += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(data)), out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    if (raw[y * (size * 4 + 1)] !== 0) throw new Error('Unexpected PNG filter');
    raw.copy(out, y * size * 4, y * (size * 4 + 1) + 1, (y + 1) * (size * 4 + 1));
  }
  return { size, rgba: out };
}

/** ICO with embedded PNG images (Windows Vista and later). */
export function encodeIco(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head[at] = size >= 256 ? 0 : size; head[at + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8); head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(image => image.png)]);
}

export function decodeIco(ico) {
  const count = ico.readUInt16LE(4);
  return Array.from({ length: count }, (_, i) => {
    const at = 6 + 16 * i, length = ico.readUInt32LE(at + 8), offset = ico.readUInt32LE(at + 12);
    return { size: ico[at] || 256, png: ico.subarray(offset, offset + length) };
  });
}

export const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const grey = [0xe8, 0xe8, 0xe8], black = [0, 0, 0];

/** Every committed raster asset with its expected pixels. */
export function assetPixels() {
  return {
    'icon.png': { size: 1024, rgba: () => renderApp(1024) },
    'tray.png': { size: 16, rgba: () => renderTray(16, grey) },
    'tray-2x.png': { size: 32, rgba: () => renderTray(32, grey) },
    'trayTemplate.png': { size: 16, rgba: () => renderTray(16, black) },
    'trayTemplate-2x.png': { size: 32, rgba: () => renderTray(32, black) },
  };
}

export function renderAssets() {
  const files = {};
  for (const [name, { size, rgba }] of Object.entries(assetPixels())) files[name] = encodePng(size, rgba());
  files['icon.ico'] = encodeIco(icoSizes.map(size => ({ size, png: encodePng(size, renderApp(size)) })));
  return files;
}
