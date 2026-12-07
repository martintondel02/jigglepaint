/**
 * Pure GIF89a encoder for JigglePaint.
 *
 * This module is intentionally DOM-free so it can run both inside the GIF module
 * worker (`gif-worker.js`) and directly in Node unit tests. It wraps the vendored
 * `gifenc` ESM build, which is the project's only runtime dependency.
 *
 * Encoding strategy:
 * - derive ONE global palette from a deterministic sample drawn from every frame,
 *   so all frames share the same color table (smaller file, no palette flicker);
 * - index each frame against that palette;
 * - write the palette and `repeat: 0` (loop forever) on the first frame only;
 * - use a constant per-frame delay of `round(1000 / fps)` ms.
 */
import { GIFEncoder, quantize, applyPalette } from '../vendor/gifenc.esm.js';

/** @typedef {(fraction: number) => void} ProgressCallback */

/** Fraction of the work represented by palette derivation (rest is per-frame encoding). */
const PALETTE_PROGRESS = 0.1;

/** Target number of RGBA samples used to derive the global palette (quality/perf tradeoff). */
const PALETTE_SAMPLE_TARGET = 65536;

/**
 * @param {unknown} value
 * @returns {value is Uint8Array|Uint8ClampedArray}
 */
function isByteView(value) {
  return (
    value instanceof Uint8Array ||
    value instanceof Uint8ClampedArray ||
    (ArrayBuffer.isView(value) && value.BYTES_PER_ELEMENT === 1)
  );
}

/**
 * gifenc reads the frame's entire underlying ArrayBuffer as Uint32 values, so a
 * zero-offset view over exactly that buffer is required. Copy otherwise.
 * @param {Uint8Array|Uint8ClampedArray} frame
 * @returns {Uint8Array|Uint8ClampedArray}
 */
function asAlignedFrame(frame) {
  if (frame.byteOffset === 0 && frame.byteLength === frame.buffer.byteLength) return frame;
  return new Uint8Array(frame);
}

/**
 * Sample RGBA bytes from every frame to derive one global palette.
 * Deterministic: the stride depends only on the frame count and pixel count.
 * @param {(Uint8Array|Uint8ClampedArray)[]} frames
 * @param {number} pixelCount width * height for one frame
 * @returns {Uint8Array} RGBA bytes, length divisible by 4
 */
function buildPaletteSample(frames, pixelCount) {
  const perFrameTarget = Math.max(1, Math.floor(PALETTE_SAMPLE_TARGET / frames.length));
  const stride = Math.max(1, Math.floor(pixelCount / perFrameTarget));
  const sampledPixels = Math.ceil(pixelCount / stride);
  const sample = new Uint8Array(sampledPixels * frames.length * 4);
  let offset = 0;
  for (const frame of frames) {
    for (let pixel = 0; pixel < pixelCount; pixel += stride) {
      const base = pixel * 4;
      sample[offset] = frame[base];
      sample[offset + 1] = frame[base + 1];
      sample[offset + 2] = frame[base + 2];
      sample[offset + 3] = frame[base + 3];
      offset += 4;
    }
  }
  // Defensive: ensure the result owns an exact-length ArrayBuffer (gifenc requires it).
  return offset === sample.byteLength ? sample : sample.slice(0, offset);
}

/**
 * Encode RGBA frames into an animated GIF89a (infinite loop).
 *
 * @param {object} opts
 * @param {Uint8Array[]} opts.frames RGBA bytes, each exactly `width * height * 4`.
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} [opts.fps=12] Frames per second written into the GIF delays.
 * @param {number} [opts.maxColors=128] Palette size, 2..256.
 * @param {ProgressCallback} [opts.onProgress] Called with a 0..1 fraction.
 * @returns {Uint8Array} Complete GIF file bytes.
 */
export function encodeGif(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('encodeGif: an options object is required');
  }
  const { frames, width, height, fps = 12, maxColors = 128, onProgress } = opts;

  if (!Array.isArray(frames) || frames.length < 1) {
    throw new Error('encodeGif: frames must be a non-empty array of RGBA byte arrays');
  }
  if (!Number.isInteger(width) || width < 1) {
    throw new RangeError(`encodeGif: width must be a positive integer, received ${String(width)}`);
  }
  if (!Number.isInteger(height) || height < 1) {
    throw new RangeError(`encodeGif: height must be a positive integer, received ${String(height)}`);
  }
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
    throw new RangeError(`encodeGif: fps must be a positive finite number, received ${String(fps)}`);
  }
  if (!Number.isInteger(maxColors) || maxColors < 2 || maxColors > 256) {
    throw new RangeError(`encodeGif: maxColors must be an integer between 2 and 256, received ${String(maxColors)}`);
  }
  if (onProgress !== undefined && onProgress !== null && typeof onProgress !== 'function') {
    throw new TypeError('encodeGif: onProgress must be a function (fraction) => void when provided');
  }

  const expectedBytes = width * height * 4;
  const normalizedFrames = new Array(frames.length);
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (!isByteView(frame)) {
      throw new TypeError(`encodeGif: frame ${index} must be a Uint8Array of RGBA bytes`);
    }
    if (frame.byteLength !== expectedBytes) {
      throw new RangeError(
        `encodeGif: frame ${index} must be ${expectedBytes} bytes (${width}x${height} RGBA), received ${frame.byteLength}`,
      );
    }
    normalizedFrames[index] = asAlignedFrame(frame);
  }

  /** @param {number} fraction */
  const report = (fraction) => {
    if (!onProgress) return;
    onProgress(Math.min(1, Math.max(0, fraction)));
  };

  report(0);

  const sample = buildPaletteSample(normalizedFrames, width * height);
  const palette = quantize(sample, maxColors);
  if (!Array.isArray(palette) || palette.length < 1) {
    throw new Error('encodeGif: could not derive a color palette from the supplied frames');
  }
  report(PALETTE_PROGRESS);

  const gif = GIFEncoder();
  const delayMs = Math.round(1000 / fps);
  for (let index = 0; index < normalizedFrames.length; index += 1) {
    const indexed = applyPalette(normalizedFrames[index], palette);
    if (index === 0) {
      // First frame carries the global color table and the NETSCAPE loop extension.
      gif.writeFrame(indexed, width, height, { palette, delay: delayMs, repeat: 0 });
    } else {
      gif.writeFrame(indexed, width, height, { delay: delayMs });
    }
    report(PALETTE_PROGRESS + (1 - PALETTE_PROGRESS) * ((index + 1) / normalizedFrames.length));
  }
  gif.finish();
  report(1);
  return gif.bytes();
}
