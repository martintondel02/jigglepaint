/**
 * Browser PNG exporter: renders a single animation frame offscreen (optionally
 * nearest-neighbor upscaled) and rasterizes it to an `image/png` Blob.
 */
import {
  assertPositiveInteger,
  assertRenderFrame,
  assertScale,
  createFrameSurface,
} from './canvas-utils.js';

const DEFAULT_SCALE = 2;
const DEFAULT_TIME = 0;

/**
 * Convert a canvas to a PNG Blob.
 * @param {HTMLCanvasElement} canvas
 * @param {string} label
 * @returns {Promise<Blob>}
 */
function canvasToPngBlob(canvas, label) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`${label}: canvas.toBlob() produced no PNG data`));
      }, 'image/png');
    } catch (error) {
      reject(new Error(`${label}: canvas.toBlob() failed`, { cause: error }));
    }
  });
}

/**
 * Export a single-frame PNG snapshot of the animation.
 *
 * @param {object} opts
 * @param {import('./canvas-utils.js').RenderFrame} opts.renderFrame Draws one frame at animation time `time` (seconds) at logical `width x height`.
 * @param {number} opts.width Logical width in pixels.
 * @param {number} opts.height Logical height in pixels.
 * @param {number} [opts.scale=2] Integer nearest-neighbor upscale, 1..4.
 * @param {number} [opts.time=0] Animation time in seconds to render.
 * @returns {Promise<Blob>} Blob with type `image/png`.
 */
export async function exportPng(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('exportPng: an options object is required');
  }
  const { renderFrame, width, height, scale = DEFAULT_SCALE, time = DEFAULT_TIME } = opts;

  assertRenderFrame(renderFrame, 'exportPng');
  assertPositiveInteger(width, 'exportPng: width');
  assertPositiveInteger(height, 'exportPng: height');
  assertScale(scale, 'exportPng');
  if (typeof time !== 'number' || !Number.isFinite(time)) {
    throw new RangeError(`exportPng: time must be a finite number of seconds, received ${String(time)}`);
  }

  const surface = createFrameSurface({ renderFrame, width, height, scale, label: 'exportPng' });
  try {
    surface.draw(time);
  } catch (error) {
    throw new Error(`exportPng: renderFrame threw at t=${time}s`, { cause: error });
  }
  return canvasToPngBlob(surface.output, 'exportPng');
}
