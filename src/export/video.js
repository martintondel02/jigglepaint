/**
 * Browser video exporter built on MediaRecorder + `canvas.captureStream`.
 *
 * The animation is rendered in real time (requestAnimationFrame) into an offscreen
 * canvas at `width*scale x height*scale`, captured by MediaRecorder, and assembled
 * into a Blob. Recorder tracks are always stopped, whether the export resolves or
 * rejects.
 */
import {
  abortError,
  assertAbortSignal,
  assertPositiveInteger,
  assertPositiveNumber,
  assertProgressCallback,
  assertRenderFrame,
  assertScale,
  createFrameSurface,
  throwIfAborted,
} from './canvas-utils.js';

/** Preferred container/codec order, MP4 first (best compatibility for sharing). */
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

const DEFAULT_FPS = 30;
const DEFAULT_DURATION = 2;
const DEFAULT_SCALE = 2;
const DEFAULT_BITS_PER_SECOND = 8000000;

/** Fraction of overall progress attributed to the real-time capture. */
const CAPTURE_PROGRESS_END = 0.98;

/**
 * Map a recorder/negotiated mime type to a file extension.
 * @param {string} mimeType
 * @returns {'webm'|'mp4'}
 */
function extensionForMimeType(mimeType) {
  return String(mimeType).toLowerCase().startsWith('video/mp4') ? 'mp4' : 'webm';
}

/**
 * Pick the best video mime type this browser can actually record.
 * @returns {string|null} e.g. `'video/mp4;codecs=avc1.42E01E'`, or `null` when
 *   MediaRecorder is unavailable / no candidate codec is supported.
 */
export function getSupportedVideoMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      // Some browsers throw for malformed codec strings; try the next candidate.
    }
  }
  return null;
}

/**
 * Export the animation as a video file using real-time canvas capture.
 *
 * @param {object} opts
 * @param {import('./canvas-utils.js').RenderFrame} opts.renderFrame Draws one frame at animation time `time` (seconds) at logical `width x height`.
 * @param {number} opts.width Logical width in pixels.
 * @param {number} opts.height Logical height in pixels.
 * @param {number} [opts.fps=30] Capture frame rate hint.
 * @param {number} [opts.duration=2] Seconds of real-time capture.
 * @param {number} [opts.scale=2] Integer nearest-neighbor upscale, 1..4.
 * @param {number} [opts.bitsPerSecond=8000000] Video bitrate.
 * @param {(fraction: number) => void} [opts.onProgress] Progress callback, 0..1.
 * @param {AbortSignal} [opts.signal] Abort support.
 * @returns {Promise<{ blob: Blob, mimeType: string, extension: 'webm'|'mp4' }>}
 */
export async function exportVideo(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('exportVideo: an options object is required');
  }
  const {
    renderFrame,
    width,
    height,
    fps = DEFAULT_FPS,
    duration = DEFAULT_DURATION,
    scale = DEFAULT_SCALE,
    bitsPerSecond = DEFAULT_BITS_PER_SECOND,
    onProgress,
    signal,
  } = opts;

  assertRenderFrame(renderFrame, 'exportVideo');
  assertPositiveInteger(width, 'exportVideo: width');
  assertPositiveInteger(height, 'exportVideo: height');
  assertPositiveNumber(fps, 'exportVideo: fps');
  assertPositiveNumber(duration, 'exportVideo: duration');
  assertScale(scale, 'exportVideo');
  assertPositiveNumber(bitsPerSecond, 'exportVideo: bitsPerSecond');
  assertProgressCallback(onProgress, 'exportVideo');
  assertAbortSignal(signal, 'exportVideo');
  throwIfAborted(signal, 'exportVideo: aborted before capture');

  const mimeType = getSupportedVideoMimeType();
  if (!mimeType) {
    throw new Error(
      'exportVideo: video capture is not supported in this browser (MediaRecorder or a supported MP4/WebM codec is unavailable)',
    );
  }
  if (typeof document === 'undefined') {
    throw new Error('exportVideo: requires a browser DOM');
  }
  if (document.visibilityState === 'hidden') {
    throw new Error('exportVideo: cannot record while the page is hidden (requestAnimationFrame is paused)');
  }

  /** @type {ReturnType<typeof createFrameSurface>|undefined} */
  let surface;
  /** @type {MediaStream|undefined} */
  let stream;
  /** @type {MediaRecorder|undefined} */
  let recorder;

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

  try {
    surface = createFrameSurface({ renderFrame, width, height, scale, label: 'exportVideo' });
    const captureCanvas = surface.output;
    if (typeof captureCanvas.captureStream !== 'function') {
      throw new Error('exportVideo: canvas.captureStream() is unavailable in this browser');
    }
    try {
      stream = captureCanvas.captureStream(fps);
    } catch (error) {
      throw new Error('exportVideo: canvas.captureStream() failed', { cause: error });
    }
    try {
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitsPerSecond });
    } catch (error) {
      throw new Error(`exportVideo: could not start MediaRecorder with "${mimeType}"`, { cause: error });
    }

    /** @type {Blob[]} */
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };

    const blob = await new Promise((resolve, reject) => {
      let stopped = false;
      /** @type {number|null} */
      let rafId = null;
      const startedAt = performance.now();
      const totalMs = duration * 1000;

      function cleanup() {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (signal) signal.removeEventListener('abort', onAbort);
      }

      /** @param {Error} error */
      function fail(error) {
        if (stopped) return;
        stopped = true;
        cleanup();
        reject(error);
      }

      function onAbort() {
        fail(abortError('exportVideo: aborted while capturing video'));
      }

      function finish() {
        if (stopped) return;
        stopped = true;
        cleanup();
        const actualMimeType = recorder.mimeType || mimeType;
        // Some browser builds report support via isTypeSupported but then fail to
        // produce data; surface that as an actionable error instead of an empty file.
        if (chunks.length === 0 || chunks.every((chunk) => chunk.size === 0)) {
          reject(
            new Error(
              `exportVideo: MediaRecorder produced no video data with "${actualMimeType}"; the browser may not actually encode this codec`,
            ),
          );
          return;
        }
        resolve(new Blob(chunks, { type: actualMimeType }));
      }

      function tick() {
        rafId = null;
        if (stopped) return;
        const elapsedMs = Math.min(performance.now() - startedAt, totalMs);
        const time = totalMs > 0 ? duration * (elapsedMs / totalMs) : duration;
        try {
          surface.draw(time);
        } catch (error) {
          fail(new Error(`exportVideo: renderFrame threw at t=${time.toFixed(4)}s`, { cause: error }));
          return;
        }
        report(Math.min(CAPTURE_PROGRESS_END, (elapsedMs / totalMs) * CAPTURE_PROGRESS_END));
        if (elapsedMs >= totalMs) {
          // Final frame has been drawn at exactly `duration`; stop and let onstop flush.
          try {
            recorder.stop();
          } catch (error) {
            fail(new Error('exportVideo: MediaRecorder.stop() failed', { cause: error }));
          }
          return;
        }
        rafId = requestAnimationFrame(tick);
      }

      recorder.onerror = (event) => {
        const error = event && event.error ? event.error : null;
        const name = error && error.name ? ` (${error.name})` : '';
        fail(new Error(`exportVideo: MediaRecorder error${name}`, { cause: error }));
      };
      recorder.onstop = () => {
        try {
          finish();
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      };

      if (signal) {
        if (signal.aborted) {
          fail(abortError('exportVideo: aborted before capture started'));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      try {
        recorder.start();
      } catch (error) {
        fail(new Error('exportVideo: MediaRecorder.start() failed', { cause: error }));
        return;
      }

      // Draw the very first frame synchronously so t=0 is always captured, then
      // continue the real-time loop on requestAnimationFrame.
      tick();
    });

    const actualMimeType = recorder.mimeType || mimeType;
    report(1);
    return { blob, mimeType: actualMimeType, extension: extensionForMimeType(actualMimeType) };
  } finally {
    if (recorder) {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Recorder already stopped/destroyed.
      }
    }
    if (stream) {
      try {
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        // Tracks already ended.
      }
    }
  }
}
