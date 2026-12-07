/**
 * Shared browser-side helpers for the JigglePaint exporters.
 *
 * `gif-core.js` and `gif-worker.js` must stay DOM-free (they are imported by Node
 * unit tests and by a module worker), so every canvas/DOM helper lives here and is
 * imported only by the browser exporters (`gif.js`, `video.js`, `png.js`).
 */

/** @typedef {(time: number, ctx: CanvasRenderingContext2D) => void} RenderFrame */

/**
 * Create a DOMException with `name === 'AbortError'` (the rejection value the
 * exporters use when an AbortSignal fires).
 * @param {string} message
 * @returns {DOMException}
 */
export function abortError(message) {
  return new DOMException(message, 'AbortError');
}

/**
 * @param {unknown} error
 * @returns {boolean} True when `error` is an AbortError-style DOMException.
 */
export function isAbortError(error) {
  return Boolean(error && typeof error === 'object' && error.name === 'AbortError');
}

/**
 * Throw an AbortError when the given signal has already been aborted.
 * @param {AbortSignal|undefined|null} signal
 * @param {string} message
 * @returns {void}
 */
export function throwIfAborted(signal, message) {
  if (signal && signal.aborted) throw abortError(message);
}

/**
 * @param {unknown} renderFrame
 * @param {string} label Export function name used in error messages.
 * @returns {void}
 */
export function assertRenderFrame(renderFrame, label) {
  if (typeof renderFrame !== 'function') {
    throw new TypeError(`${label}: renderFrame must be a function (time, ctx) => void`);
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {void}
 */
export function assertPositiveInteger(value, label) {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer, received ${String(value)}`);
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {void}
 */
export function assertPositiveNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number, received ${String(value)}`);
  }
}

/**
 * @param {unknown} scale
 * @param {string} label
 * @returns {void}
 */
export function assertScale(scale, label) {
  if (!Number.isInteger(scale) || scale < 1 || scale > 4) {
    throw new RangeError(`${label}: scale must be an integer between 1 and 4, received ${String(scale)}`);
  }
}

/**
 * @param {unknown} onProgress
 * @param {string} label
 * @returns {void}
 */
export function assertProgressCallback(onProgress, label) {
  if (onProgress !== undefined && onProgress !== null && typeof onProgress !== 'function') {
    throw new TypeError(`${label}: onProgress must be a function (fraction) => void when provided`);
  }
}

/**
 * @param {unknown} signal
 * @param {string} label
 * @returns {void}
 */
export function assertAbortSignal(signal, label) {
  if (signal === undefined || signal === null) return;
  if (typeof signal !== 'object' || typeof signal.addEventListener !== 'function') {
    throw new TypeError(`${label}: signal must be an AbortSignal when provided`);
  }
}

/**
 * Create an unattached canvas element.
 * @param {number} width
 * @param {number} height
 * @param {string} label
 * @returns {HTMLCanvasElement}
 */
export function createCanvas(width, height, label) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    throw new Error(`${label}: requires a browser DOM (document.createElement is unavailable)`);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {string} label
 * @param {boolean} [readFrequently=false]
 * @returns {CanvasRenderingContext2D}
 */
export function get2dContext(canvas, label, readFrequently = false) {
  const ctx = canvas.getContext('2d', { willReadFrequently: readFrequently });
  if (!ctx) throw new Error(`${label}: unable to create a 2D canvas context`);
  return ctx;
}

/**
 * Offscreen render surface shared by the exporters. It owns a logical-size canvas
 * (`width x height`) and, when `scale > 1`, a second canvas that receives a
 * nearest-neighbor upscale (`width*scale x height*scale`). Nothing is ever
 * attached to the document.
 *
 * @param {object} opts
 * @param {RenderFrame} opts.renderFrame Draws one frame at animation time `time`.
 * @param {number} opts.width   Logical width in pixels.
 * @param {number} opts.height  Logical height in pixels.
 * @param {number} opts.scale   Integer nearest-neighbor scale, 1..4.
 * @param {string} opts.label   Export function name used in error messages.
 * @param {boolean} [opts.readFrequently=false] Hint for `getImageData`-heavy paths.
 * @returns {{
 *   logical: HTMLCanvasElement,
 *   logicalCtx: CanvasRenderingContext2D,
 *   output: HTMLCanvasElement,
 *   outputCtx: CanvasRenderingContext2D,
 *   width: number,
 *   height: number,
 *   outWidth: number,
 *   outHeight: number,
 *   draw: (time: number) => void,
 * }}
 */
export function createFrameSurface({ renderFrame, width, height, scale, label, readFrequently = false }) {
  const logical = createCanvas(width, height, label);
  const logicalCtx = get2dContext(logical, label, readFrequently);
  const outWidth = width * scale;
  const outHeight = height * scale;
  let output = logical;
  let outputCtx = logicalCtx;
  if (scale > 1) {
    output = createCanvas(outWidth, outHeight, label);
    outputCtx = get2dContext(output, label, readFrequently);
    outputCtx.imageSmoothingEnabled = false;
    if ('imageSmoothingQuality' in outputCtx) outputCtx.imageSmoothingQuality = 'low';
  }
  /** @param {number} time */
  const draw = (time) => {
    renderFrame(time, logicalCtx);
    if (scale > 1) {
      // Nearest-neighbor upscale: smoothing disabled, integer destination rect.
      outputCtx.drawImage(logical, 0, 0, outWidth, outHeight);
    }
  };
  return {
    logical,
    logicalCtx,
    output,
    outputCtx,
    width,
    height,
    outWidth,
    outHeight,
    draw,
  };
}
