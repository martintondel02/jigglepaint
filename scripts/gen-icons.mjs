#!/usr/bin/env node
/**
 * Generate PWA icons for JigglePaint without any image dependencies.
 *
 * Draws a chunky pixel rainbow squiggle (matching the brand mark) on the warm
 * paper background, then writes PNGs using a tiny hand-rolled PNG encoder.
 * Run with: npm run icons
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICON_DIR = resolve(ROOT, 'icons');

const PAPER = [253, 251, 244];
const BACKDROP = [247, 239, 223];
const RAINBOW = [
  [255, 77, 94],
  [255, 140, 66],
  [255, 210, 63],
  [184, 242, 74],
  [61, 220, 132],
  [76, 201, 240],
  [67, 97, 238],
  [177, 92, 255],
];

/* ---------------------------- PNG encoding ---------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** @param {Buffer} buffer @returns {number} */
function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** @param {string} type @param {Buffer} data @returns {Buffer} */
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

/**
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} rgba
 * @returns {Buffer}
 */
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1,
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------------------- tiny raster ---------------------------- */

/**
 * @param {number} width
 * @param {number} height
 * @param {number[]} color
 */
function createSurface(width, height, color) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = color[0];
    data[i * 4 + 1] = color[1];
    data[i * 4 + 2] = color[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** @param {{width:number,height:number,data:Uint8Array}} surface */
function setPixel(surface, x, y, color) {
  if (x < 0 || y < 0 || x >= surface.width || y >= surface.height) return;
  const offset = (y * surface.width + x) * 4;
  surface.data[offset] = color[0];
  surface.data[offset + 1] = color[1];
  surface.data[offset + 2] = color[2];
  surface.data[offset + 3] = 255;
}

/** @param {{width:number,height:number,data:Uint8Array}} surface */
function fillDisc(surface, cx, cy, radius, color) {
  const r = Math.max(0.5, radius);
  const x0 = Math.floor(cx - r);
  const x1 = Math.ceil(cx + r);
  const y0 = Math.floor(cy - r);
  const y1 = Math.ceil(cy + r);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r * r) setPixel(surface, x, y, color);
    }
  }
}

/** @param {{width:number,height:number,data:Uint8Array}} surface */
function fillRect(surface, x, y, width, height, color) {
  for (let yy = y; yy < y + height; yy += 1) {
    for (let xx = x; xx < x + width; xx += 1) setPixel(surface, xx, yy, color);
  }
}

/** 4-point sparkle diamond. */
function drawSparkle(surface, cx, cy, size, color) {
  for (let dy = -size; dy <= size; dy += 1) {
    const span = Math.max(1, Math.round(size - Math.abs(dy) * (size / (size + 1))));
    fillRect(surface, Math.round(cx - span), Math.round(cy + dy), span * 2 + 1, 1, color);
  }
}

/**
 * @param {number} size output size in px
 * @param {boolean} maskable
 * @returns {Uint8Array} RGBA
 */
function renderIcon(size, maskable) {
  const surface = createSurface(size, size, maskable ? PAPER : BACKDROP);
  // Inner rounded "app tile" plate for non-maskable icons.
  if (!maskable) {
    const inset = Math.round(size * 0.04);
    fillRect(surface, inset, inset, size - inset * 2, size - inset * 2, PAPER);
  }
  const artScale = maskable ? 0.7 : 0.94;
  const offset = (1 - artScale) / 2;
  const toX = (t) => (offset + t * artScale) * size;
  const toY = (t) => (offset + t * artScale) * size;
  const radius = (maskable ? 0.062 : 0.078) * size;
  const samples = Math.max(40, Math.round(size / 5));
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const x = toX(0.16 + 0.68 * t);
    const y = toY(0.56 + 0.28 * Math.sin(t * Math.PI * 2.2 + 0.5) - 0.1 * Math.cos(t * Math.PI * 1.1));
    const color = RAINBOW[Math.min(RAINBOW.length - 1, Math.floor(t * RAINBOW.length))];
    fillDisc(surface, x, y, radius, color);
  }
  // Sparkles for a playful finish.
  drawSparkle(surface, toX(0.8), toY(0.24), Math.round(size * 0.036), [255, 210, 63]);
  drawSparkle(surface, toX(0.24), toY(0.22), Math.round(size * 0.026), [76, 201, 240]);
  return surface.data;
}

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="JigglePaint">
  <defs>
    <linearGradient id="rainbow" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#ff4d5e"/>
      <stop offset="0.35" stop-color="#ff8c42"/>
      <stop offset="0.55" stop-color="#ffd23f"/>
      <stop offset="0.72" stop-color="#3ddc84"/>
      <stop offset="0.86" stop-color="#4cc9f0"/>
      <stop offset="1" stop-color="#7b5cff"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="#fdfbf4"/>
  <rect x="3" y="3" width="58" height="58" rx="12" fill="#f7efdf"/>
  <path d="M12 40 C 18 18, 24 16, 27 32 S 36 46, 40 28 S 50 16, 53 26"
        fill="none" stroke="url(#rainbow)" stroke-width="8" stroke-linecap="round"/>
  <path d="M50 13 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill="#ffd23f" stroke="#1f1d2b" stroke-width="1.4" stroke-linejoin="round"/>
</svg>
`;

mkdirSync(ICON_DIR, { recursive: true });

const outputs = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
];

for (const output of outputs) {
  const rgba = renderIcon(output.size, output.maskable);
  writeFileSync(resolve(ICON_DIR, output.file), encodePng(output.size, output.size, rgba));
  console.log(`icons/${output.file} (${output.size}×${output.size})`);
}

writeFileSync(resolve(ICON_DIR, 'icon.svg'), ICON_SVG);
console.log('icons/icon.svg');

/* ------------------------- Android / Capacitor assets ------------------------- */

/**
 * @param {number} width
 * @param {number} height
 * @returns {{width:number,height:number,data:Uint8Array}}
 */
function createTransparentSurface(width, height) {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

/**
 * Draw the rainbow squiggle + sparkles centered on a surface.
 * @param {{width:number,height:number,data:Uint8Array}} surface
 * @param {{scale?: number, radius?: number}} [options]
 */
function drawSquiggle(surface, options = {}) {
  const { scale = 0.9, radius = 0.07 } = options;
  const size = surface.width;
  const toX = (t) => (0.5 + (t - 0.5) * scale) * size;
  const toY = (t) => (0.5 + (t - 0.5) * scale) * size;
  const brushRadius = radius * size;
  const samples = Math.max(40, Math.round(size / 5));
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const x = toX(0.16 + 0.68 * t);
    const y = toY(0.56 + 0.28 * Math.sin(t * Math.PI * 2.2 + 0.5) - 0.1 * Math.cos(t * Math.PI * 1.1));
    const color = RAINBOW[Math.min(RAINBOW.length - 1, Math.floor(t * RAINBOW.length))];
    fillDisc(surface, x, y, brushRadius, color);
  }
  drawSparkle(surface, toX(0.8), toY(0.24), Math.round(size * 0.032 * scale), [255, 210, 63]);
  drawSparkle(surface, toX(0.24), toY(0.22), Math.round(size * 0.024 * scale), [76, 201, 240]);
}

function renderIconOnly(size) {
  const surface = createSurface(size, size, PAPER);
  drawSquiggle(surface, { scale: 0.94, radius: 0.072 });
  return surface.data;
}

function renderForeground(size) {
  const surface = createTransparentSurface(size, size);
  drawSquiggle(surface, { scale: 0.62, radius: 0.05 });
  return surface.data;
}

function renderSplash(size, dark) {
  const background = dark ? [21, 16, 32] : [247, 239, 223];
  const dot = dark ? [42, 34, 60] : [236, 226, 207];
  const surface = createSurface(size, size, background);
  const grid = Math.round(size / 24);
  for (let y = grid; y < size; y += grid) {
    for (let x = grid; x < size; x += grid) fillRect(surface, x, y, 2, 2, dot);
  }
  drawSquiggle(surface, { scale: 0.34, radius: 0.03 });
  return surface.data;
}

const RES_DIR = resolve(ROOT, 'resources');
mkdirSync(RES_DIR, { recursive: true });

const androidOutputs = [
  { file: 'icon-only.png', data: renderIconOnly(1024) },
  { file: 'icon-foreground.png', data: renderForeground(1024) },
  { file: 'icon-background.png', data: createSurface(1024, 1024, PAPER).data },
  { file: 'splash.png', data: renderSplash(2732, false) },
  { file: 'splash-dark.png', data: renderSplash(2732, true) },
];
for (const output of androidOutputs) {
  const size = output.file.startsWith('splash') ? 2732 : 1024;
  writeFileSync(resolve(RES_DIR, output.file), encodePng(size, size, output.data));
}
console.log('resources/ generated for capacitor-assets');

