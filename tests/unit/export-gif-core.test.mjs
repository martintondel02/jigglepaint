/**
 * Unit tests for the pure GIF encoder (`src/export/gif-core.js`).
 *
 * These tests run in plain Node: synthetic RGBA frames go in, GIF bytes come out,
 * and the bytes are parsed structurally (no browser, no canvas, no network).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { encodeGif } from '../../src/export/gif-core.js';

const WIDTH = 16;
const HEIGHT = 12;
const FRAME_BYTES = WIDTH * HEIGHT * 4;

const COLORS = [
  [31, 29, 43],
  [253, 251, 244],
  [255, 77, 94],
  [67, 97, 238],
  [61, 220, 132],
  [255, 210, 63],
];

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @returns {number} little-endian uint16
 */
function readU16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {number} length
 * @returns {string}
 */
function ascii(bytes, offset, length) {
  let text = '';
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(bytes[offset + index]);
  return text;
}

/**
 * Minimal structural GIF89a parser. Walks the block stream instead of grepping for
 * bytes, so LZW data can never be mistaken for an image separator.
 * @param {Uint8Array} bytes
 * @returns {{ signature: string, width: number, height: number, hasGlobalColorTable: boolean, globalColorTableSize: number, frames: number, delays: number[], loopCount: number|null, trailerOffset: number }}
 */
function parseGif(bytes) {
  assert.ok(bytes.length >= 13, 'GIF too short for a logical screen descriptor');
  const signature = ascii(bytes, 0, 6);
  const width = readU16LE(bytes, 6);
  const height = readU16LE(bytes, 8);
  const packed = bytes[10];
  const hasGlobalColorTable = Boolean(packed & 0x80);
  const globalColorTableSize = hasGlobalColorTable ? 2 ** ((packed & 0x07) + 1) : 0;
  let offset = 13 + globalColorTableSize * 3;
  let frames = 0;
  /** @type {number[]} */
  const delays = [];
  /** @type {number|null} */
  let loopCount = null;
  let trailerOffset = -1;

  while (offset < bytes.length) {
    const block = bytes[offset];
    if (block === 0x3b) {
      trailerOffset = offset;
      break;
    }
    if (block === 0x21) {
      const label = bytes[offset + 1];
      offset += 2;
      if (label === 0xf9) {
        // Graphic Control Extension: fixed 4-byte payload + terminator.
        assert.equal(bytes[offset], 4, 'GCE should have a 4-byte payload');
        delays.push(readU16LE(bytes, offset + 2));
        offset += 1 + 4 + 1;
        continue;
      }
      if (label === 0xff) {
        const size = bytes[offset];
        const identifier = ascii(bytes, offset + 1, size);
        offset += 1 + size;
        while (offset < bytes.length) {
          const subSize = bytes[offset];
          offset += 1;
          if (subSize === 0) break;
          if (identifier === 'NETSCAPE2.0' && subSize === 3 && bytes[offset] === 1) {
            loopCount = readU16LE(bytes, offset + 1);
          }
          offset += subSize;
        }
        continue;
      }
      // Any other extension: skip its sub-block chain.
      while (offset < bytes.length) {
        const subSize = bytes[offset];
        offset += 1;
        if (subSize === 0) break;
        offset += subSize;
      }
      continue;
    }
    if (block === 0x2c) {
      const descriptorPacked = bytes[offset + 9];
      offset += 10;
      if (descriptorPacked & 0x80) {
        offset += 3 * 2 ** ((descriptorPacked & 0x07) + 1);
      }
      offset += 1; // LZW minimum code size
      while (offset < bytes.length) {
        const subSize = bytes[offset];
        offset += 1;
        if (subSize === 0) break;
        offset += subSize;
      }
      frames += 1;
      continue;
    }
    throw new Error(`unexpected GIF block 0x${block.toString(16)} at byte ${offset}`);
  }

  assert.notEqual(trailerOffset, -1, 'GIF is missing the 0x3B trailer');
  assert.equal(trailerOffset, bytes.length - 1, 'GIF trailer must be the final byte');
  return { signature, width, height, hasGlobalColorTable, globalColorTableSize, frames, delays, loopCount, trailerOffset };
}

/**
 * Build one deterministic synthetic RGBA frame (bouncing block + gradient backdrop).
 * @param {number} index
 * @returns {Uint8Array}
 */
function makeFrame(index) {
  const bytes = new Uint8Array(FRAME_BYTES);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const base = (y * WIDTH + x) * 4;
      const inBlock = x >= index * 3 && x < index * 3 + 6 && y >= 2 && y < 9;
      const color = inBlock ? COLORS[index % COLORS.length] : COLORS[1];
      const shade = inBlock ? 0 : (x + y) % 5;
      bytes[base] = Math.max(0, Math.min(255, color[0] - shade));
      bytes[base + 1] = Math.max(0, Math.min(255, color[1] - shade));
      bytes[base + 2] = Math.max(0, Math.min(255, color[2] - shade));
      bytes[base + 3] = 255;
    }
  }
  return bytes;
}

/**
 * @param {number} count
 * @returns {Uint8Array[]}
 */
function makeFrames(count) {
  return Array.from({ length: count }, (_, index) => makeFrame(index));
}

describe('encodeGif', () => {
  it('produces a valid infinite-loop GIF89a with one image per frame', () => {
    const frames = makeFrames(3);
    const gif = encodeGif({ frames, width: WIDTH, height: HEIGHT, fps: 12 });
    const parsed = parseGif(gif);

    assert.equal(parsed.signature, 'GIF89a');
    assert.equal(parsed.width, WIDTH);
    assert.equal(parsed.height, HEIGHT);
    assert.equal(parsed.frames, 3);
    assert.equal(parsed.hasGlobalColorTable, true);
    assert.ok(
      [2, 4, 8, 16, 32, 64, 128, 256].includes(parsed.globalColorTableSize),
      `color table size should be a power of two, got ${parsed.globalColorTableSize}`,
    );
    assert.equal(parsed.loopCount, 0, 'NETSCAPE loop count should be 0 (forever)');
    assert.equal(gif[gif.length - 1], 0x3b, 'last byte should be the GIF trailer');
    assert.ok(gif.length > 100, 'encoded GIF should not be empty');
  });

  it('writes a constant per-frame delay derived from fps', () => {
    const frames = makeFrames(2);
    // round(1000/12) = 83 ms -> round(83/10) = 8 centiseconds
    assert.deepEqual(parseGif(encodeGif({ frames, width: WIDTH, height: HEIGHT, fps: 12 })).delays, [8, 8]);
    // 10 fps -> exactly 10 centiseconds
    assert.deepEqual(parseGif(encodeGif({ frames, width: WIDTH, height: HEIGHT, fps: 10 })).delays, [10, 10]);
    // 25 fps -> round(40) = 40 ms -> 4 centiseconds
    assert.deepEqual(parseGif(encodeGif({ frames, width: WIDTH, height: HEIGHT, fps: 25 })).delays, [4, 4]);
    // 7 fps -> round(142.857) = 143 ms -> round(14.3) = 14 centiseconds
    assert.deepEqual(parseGif(encodeGif({ frames, width: WIDTH, height: HEIGHT, fps: 7 })).delays, [14, 14]);
  });

  it('is byte-for-byte deterministic for identical input', () => {
    const first = encodeGif({ frames: makeFrames(4), width: WIDTH, height: HEIGHT, fps: 12, maxColors: 64 });
    const second = encodeGif({ frames: makeFrames(4), width: WIDTH, height: HEIGHT, fps: 12, maxColors: 64 });
    assert.equal(first.length, second.length);
    assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)), 0);
  });

  it('encodes a single frame', () => {
    const parsed = parseGif(encodeGif({ frames: makeFrames(1), width: WIDTH, height: HEIGHT, fps: 12 }));
    assert.equal(parsed.frames, 1);
    assert.deepEqual(parsed.delays, [8]);
    assert.equal(parsed.loopCount, 0);
  });

  it('honours maxColors in the global color table', () => {
    const frames = makeFrames(3);
    const twoColors = parseGif(encodeGif({ frames, width: WIDTH, height: HEIGHT, fps: 12, maxColors: 2 }));
    assert.equal(twoColors.globalColorTableSize, 2);

    const wide = parseGif(encodeGif({ frames, width: WIDTH, height: HEIGHT, fps: 12, maxColors: 256 }));
    assert.ok(wide.globalColorTableSize >= 2 && wide.globalColorTableSize <= 256);
  });

  it('normalises non-zero-offset byte views to the frame data only', () => {
    const frames = makeFrames(3);
    const backing = new Uint8Array(FRAME_BYTES * 2);
    frames.forEach((frame, index) => backing.set(frame, index === 0 ? FRAME_BYTES : 0));
    const view = backing.subarray(FRAME_BYTES);

    const fromView = encodeGif({ frames: [view], width: WIDTH, height: HEIGHT, fps: 12 });
    const fromFrame = encodeGif({ frames: [frames[0]], width: WIDTH, height: HEIGHT, fps: 12 });
    assert.equal(Buffer.compare(Buffer.from(fromView), Buffer.from(fromFrame)), 0);
  });

  it('reports monotonic progress from 0 to 1', () => {
    /** @type {number[]} */
    const seen = [];
    encodeGif({
      frames: makeFrames(4),
      width: WIDTH,
      height: HEIGHT,
      fps: 12,
      onProgress: (fraction) => seen.push(fraction),
    });
    assert.equal(seen[0], 0);
    assert.equal(seen[seen.length - 1], 1);
    assert.ok(seen.length >= 5, 'expected at least one progress event per frame');
    for (let index = 0; index < seen.length; index += 1) {
      assert.ok(seen[index] >= 0 && seen[index] <= 1, `progress out of range: ${seen[index]}`);
      if (index > 0) assert.ok(seen[index] >= seen[index - 1], `progress went backwards at ${index}`);
    }
  });

  it('rejects invalid input with actionable errors', () => {
    assert.throws(() => encodeGif(), TypeError);
    assert.throws(() => encodeGif(/** @type {any} */ ({})), /frames must be a non-empty array/);
    assert.throws(() => encodeGif({ frames: [], width: WIDTH, height: HEIGHT }), /frames must be a non-empty array/);
    assert.throws(
      () => encodeGif({ frames: makeFrames(1), width: 0, height: HEIGHT }),
      /width must be a positive integer/,
    );
    assert.throws(
      () => encodeGif({ frames: makeFrames(1), width: WIDTH, height: 1.5 }),
      /height must be a positive integer/,
    );
    assert.throws(
      () => encodeGif({ frames: makeFrames(1), width: WIDTH, height: HEIGHT, fps: 0 }),
      /fps must be a positive finite number/,
    );
    assert.throws(
      () => encodeGif({ frames: makeFrames(1), width: WIDTH, height: HEIGHT, maxColors: 1 }),
      /maxColors must be an integer between 2 and 256/,
    );
    assert.throws(
      () => encodeGif({ frames: makeFrames(1), width: WIDTH, height: HEIGHT, maxColors: 257 }),
      /maxColors must be an integer between 2 and 256/,
    );
    assert.throws(
      () => encodeGif({ frames: [new Uint8Array(FRAME_BYTES - 4)], width: WIDTH, height: HEIGHT }),
      /must be 768 bytes \(16x12 RGBA\)/,
    );
    assert.throws(
      () => encodeGif({ frames: /** @type {any} */ ([new Array(FRAME_BYTES).fill(0)]), width: WIDTH, height: HEIGHT }),
      /must be a Uint8Array/,
    );
    assert.throws(
      () => encodeGif({ frames: makeFrames(1), width: WIDTH, height: HEIGHT, onProgress: 42 }),
      TypeError,
    );
  });
});
