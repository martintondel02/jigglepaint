/**
 * Browser GIF exporter.
 *
 * Renders the animation offscreen (never touching the on-screen canvas), optionally
 * upscales with nearest-neighbor filtering, encodes the frames in a module worker
 * (`./gif-worker.js`) and falls back to main-thread encoding when worker
 * construction or module-worker loading is unavailable.
 */
import { encodeGif } from './gif-core.js';
import {
  abortError,
  assertAbortSignal,
  assertPositiveInteger,
  assertPositiveNumber,
  assertProgressCallback,
  assertRenderFrame,
  assertScale,
  createFrameSurface,
  isAbortError,
  throwIfAborted,
} from './canvas-utils.js';

const DEFAULT_FPS = 12;
const DEFAULT_DURATION = 2;
const DEFAULT_MAX_COLORS = 128;
const DEFAULT_SCALE = 2;

/** Fraction of overall progress attributed to rendering (the rest is encoding). */
const RENDER_PROGRESS_END = 0.6;

/** Abort the worker and fall back if it stays silent for this long. */
const WORKER_INACTIVITY_TIMEOUT_MS = 60000;

/** Raised when the worker cannot be used; the caller may fall back to the main thread. */
class WorkerUnavailableError extends Error {
  /**
   * @param {string} message
   * @param {unknown} [cause]
   */
  constructor(message, cause) {
    super(message, { cause });
    this.name = 'WorkerUnavailableError';
  }
}

/**
 * Render every GIF frame as RGBA bytes at the output (possibly upscaled) size.
 *
 * @param {object} opts
 * @param {import('./canvas-utils.js').RenderFrame} opts.renderFrame
 * @param {number} opts.width Logical width.
 * @param {number} opts.height Logical height.
 * @param {number} opts.frameCount
 * @param {number} opts.fps
 * @param {number} opts.scale Integer 1..4.
 * @param {AbortSignal} [opts.signal]
 * @param {(fraction: number) => void} [opts.onRenderProgress]
 * @returns {Promise<{ frames: Uint8Array[], outWidth: number, outHeight: number }>}
 */
async function renderGifFrames({ renderFrame, width, height, frameCount, fps, scale, signal, onRenderProgress }) {
  const surface = createFrameSurface({
    renderFrame,
    width,
    height,
    scale,
    label: 'exportGif',
    readFrequently: true,
  });
  const frames = [];
  for (let index = 0; index < frameCount; index += 1) {
    throwIfAborted(signal, 'exportGif: aborted while rendering frames');
    const time = index / fps;
    try {
      surface.draw(time);
    } catch (error) {
      throw new Error(`exportGif: renderFrame threw while drawing frame ${index} (t=${time}s)`, { cause: error });
    }
    const imageData = surface.outputCtx.getImageData(0, 0, surface.outWidth, surface.outHeight);
    // Copy: ImageData storage is reused by the browser between reads.
    frames.push(new Uint8Array(imageData.data));
    if (onRenderProgress) onRenderProgress((index + 1) / frameCount);
    if (index + 1 < frameCount) {
      // Yield so the UI can repaint progress and AbortSignal listeners can run.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return { frames, outWidth: surface.outWidth, outHeight: surface.outHeight };
}

/**
 * Encode frames in the GIF module worker.
 * Rejects with WorkerUnavailableError when the worker itself cannot be used
 * (construction/loading failure); genuine encoding errors reject with Error.
 *
 * @param {object} opts
 * @param {Uint8Array[]} opts.frames
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} opts.fps
 * @param {number} opts.maxColors
 * @param {(fraction: number) => void} [opts.onProgress]
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<Uint8Array>}
 */
function encodeInWorker({ frames, width, height, fps, maxColors, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    /** @type {Worker} */
    let worker;
    try {
      // `import.meta.url` keeps this working when the app is served from a subpath.
      worker = new Worker(new URL('./gif-worker.js', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(new WorkerUnavailableError('exportGif: module workers are unavailable; using main-thread encoding', error));
      return;
    }

    let settled = false;
    /** @type {ReturnType<typeof setTimeout>|null} */
    let watchdog = null;

    function stopWatchdog() {
      if (watchdog !== null) {
        clearTimeout(watchdog);
        watchdog = null;
      }
    }

    /**
     * @param {(value: any) => void} settle
     * @param {any} value
     */
    function finish(settle, value) {
      if (settled) return;
      settled = true;
      stopWatchdog();
      if (signal) signal.removeEventListener('abort', handleAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      try {
        worker.terminate();
      } catch {
        // Worker already gone; nothing to clean up.
      }
      settle(value);
    }

    function handleAbort() {
      finish(reject, abortError('exportGif: aborted while encoding the GIF'));
    }

    function armWatchdog() {
      stopWatchdog();
      watchdog = setTimeout(() => {
        finish(reject, new WorkerUnavailableError('exportGif: the GIF worker stopped responding; using main-thread encoding'));
      }, WORKER_INACTIVITY_TIMEOUT_MS);
    }

    worker.onmessage = (event) => {
      const message = event ? event.data : null;
      if (!message || typeof message !== 'object') return;
      if (message.type === 'progress') {
        armWatchdog();
        if (onProgress) onProgress(Number(message.fraction) || 0);
        return;
      }
      if (message.type === 'done') {
        const bytes = message.bytes instanceof ArrayBuffer ? new Uint8Array(message.bytes) : null;
        if (!bytes || bytes.byteLength === 0) {
          finish(reject, new Error('exportGif: the GIF worker returned empty output'));
          return;
        }
        finish(resolve, bytes);
        return;
      }
      if (message.type === 'error') {
        finish(reject, new Error(`exportGif: GIF encoding failed: ${message.message || 'unknown worker error'}`));
      }
    };

    worker.onerror = (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      const detail = (event && event.message) || 'script error';
      finish(
        reject,
        new WorkerUnavailableError(`exportGif: the GIF worker failed to run (${detail}); using main-thread encoding`),
      );
    };

    worker.onmessageerror = () => {
      finish(reject, new WorkerUnavailableError('exportGif: could not deserialize a message from the GIF worker'));
    };

    if (signal) {
      if (signal.aborted) {
        finish(reject, abortError('exportGif: aborted before encoding the GIF'));
        return;
      }
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    armWatchdog();
    try {
      const buffers = frames.map((frame) => frame.buffer);
      worker.postMessage({ type: 'encode', frames: buffers, width, height, fps, maxColors }, buffers);
    } catch (error) {
      // Structured-clone failure: buffers were not detached, so the caller can reuse them.
      finish(reject, new WorkerUnavailableError('exportGif: could not send frames to the GIF worker', error));
    }
  });
}

/**
 * Export the animation as a looping animated GIF.
 *
 * @param {object} opts
 * @param {import('./canvas-utils.js').RenderFrame} opts.renderFrame Draws one frame at animation time `time` (seconds) at logical `width x height`.
 * @param {number} opts.width Logical width in pixels.
 * @param {number} opts.height Logical height in pixels.
 * @param {number} [opts.fps=12] Animation frames per second.
 * @param {number} [opts.duration=2] Duration in seconds; frameCount = max(1, round(fps * duration)).
 * @param {number} [opts.maxColors=128] GIF palette size, 2..256.
 * @param {number} [opts.scale=2] Integer nearest-neighbor upscale, 1..4.
 * @param {(fraction: number) => void} [opts.onProgress] Progress callback, 0..1.
 * @param {AbortSignal} [opts.signal] Abort support.
 * @returns {Promise<Blob>} Blob with type `image/gif`.
 */
export async function exportGif(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('exportGif: an options object is required');
  }
  const {
    renderFrame,
    width,
    height,
    fps = DEFAULT_FPS,
    duration = DEFAULT_DURATION,
    maxColors = DEFAULT_MAX_COLORS,
    scale = DEFAULT_SCALE,
    onProgress,
    signal,
  } = opts;

  assertRenderFrame(renderFrame, 'exportGif');
  assertPositiveInteger(width, 'exportGif: width');
  assertPositiveInteger(height, 'exportGif: height');
  assertPositiveNumber(fps, 'exportGif: fps');
  assertPositiveNumber(duration, 'exportGif: duration');
  if (!Number.isInteger(maxColors) || maxColors < 2 || maxColors > 256) {
    throw new RangeError(`exportGif: maxColors must be an integer between 2 and 256, received ${String(maxColors)}`);
  }
  assertScale(scale, 'exportGif');
  assertProgressCallback(onProgress, 'exportGif');
  assertAbortSignal(signal, 'exportGif');

  const frameCount = Math.max(1, Math.round(fps * duration));

  let lastProgress = -1;
  /** @param {number} fraction */
  const report = (fraction) => {
    if (!onProgress) return;
    const clamped = Math.max(0, Math.min(1, fraction));
    if (clamped < lastProgress) return;
    lastProgress = clamped;
    onProgress(clamped);
  };

  report(0);
  throwIfAborted(signal, 'exportGif: aborted before rendering frames');

  const rendered = await renderGifFrames({
    renderFrame,
    width,
    height,
    frameCount,
    fps,
    scale,
    signal,
    onRenderProgress: (fraction) => report(RENDER_PROGRESS_END * fraction),
  });
  throwIfAborted(signal, 'exportGif: aborted after rendering frames');

  let frames = rendered.frames;
  let bytes;
  const encodeProgress = (fraction) => report(RENDER_PROGRESS_END + (1 - RENDER_PROGRESS_END) * fraction);

  if (typeof Worker === 'function') {
    try {
      bytes = await encodeInWorker({
        frames,
        width: rendered.outWidth,
        height: rendered.outHeight,
        fps,
        maxColors,
        signal,
        onProgress: encodeProgress,
      });
    } catch (error) {
      if (isAbortError(error) || !(error instanceof WorkerUnavailableError)) throw error;
      // Worker infrastructure failed. Frames were transferred, so re-render them
      // silently (same deterministic renderFrame) before the main-thread fallback.
      if (frames.some((frame) => frame.byteLength === 0)) {
        const rerendered = await renderGifFrames({ renderFrame, width, height, frameCount, fps, scale, signal });
        frames = rerendered.frames;
      }
      throwIfAborted(signal, 'exportGif: aborted before main-thread encoding');
      bytes = encodeGif({
        frames,
        width: rendered.outWidth,
        height: rendered.outHeight,
        fps,
        maxColors,
        onProgress: encodeProgress,
      });
    }
  } else {
    bytes = encodeGif({
      frames,
      width: rendered.outWidth,
      height: rendered.outHeight,
      fps,
      maxColors,
      onProgress: encodeProgress,
    });
  }

  report(1);
  return new Blob([bytes], { type: 'image/gif' });
}
