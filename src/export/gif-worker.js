/**
 * Module worker that encodes GIFs off the main thread.
 *
 * The worker owns no DOM APIs; it receives RGBA frame buffers (transferred), calls
 * the pure `encodeGif` implementation and transfers the finished GIF bytes back.
 *
 * Protocol (main thread -> worker):
 *   { type: 'encode', frames: ArrayBuffer[], width, height, fps, maxColors }
 * Protocol (worker -> main thread):
 *   { type: 'progress', fraction }
 *   { type: 'done', bytes: ArrayBuffer }        // transferred
 *   { type: 'error', message, stack? }
 */
import { encodeGif } from './gif-core.js';

/**
 * @param {unknown} data
 * @returns {boolean}
 */
function isEncodeRequest(data) {
  if (!data || typeof data !== 'object') return false;
  return /** @type {{ type?: unknown }} */ (data).type === 'encode';
}

/**
 * @param {MessageEvent} event
 * @returns {void}
 */
function handleMessage(event) {
  const message = event.data;
  if (!isEncodeRequest(message)) return;
  try {
    if (!Array.isArray(message.frames) || message.frames.length < 1) {
      throw new Error('gif-worker: frames must be a non-empty array of ArrayBuffers');
    }
    const frames = message.frames.map((buffer) => new Uint8Array(buffer));
    const bytes = encodeGif({
      frames,
      width: message.width,
      height: message.height,
      fps: message.fps,
      maxColors: message.maxColors,
      onProgress: (fraction) => self.postMessage({ type: 'progress', fraction }),
    });
    self.postMessage({ type: 'done', bytes: bytes.buffer }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
}

// Only install the handler in a real worker scope; this keeps the module importable
// (side-effect free) from Node tooling as well.
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof self.document === 'undefined') {
  self.onmessage = handleMessage;
}
