/**
 * Standalone browser harness for the JigglePaint exporters.
 *
 * This file is intentionally independent from the app (`src/app.js`, renderer, project
 * model). It draws its own deterministic fake animation and exercises the public
 * exporter contracts from `docs/CONTRACTS.md`:
 *
 *  - manual export buttons with progress/status readout;
 *  - `window.__exportHarness` for Playwright automation (`tests/export-smoke.mjs`);
 *  - `window.__exportResults` with the latest run summaries.
 */
import { exportFileName } from '../src/export/filename.js';
import { exportGif } from '../src/export/gif.js';
import { exportPng } from '../src/export/png.js';
import { exportVideo, getSupportedVideoMimeType } from '../src/export/video.js';

/** Fixed harness configuration. */
const CONFIG = {
  width: 96,
  height: 96,
  gif: { fps: 12, duration: 1.25, scale: 2, maxColors: 64 },
  png: { scale: 2, time: 0.5 },
  video: { fps: 24, duration: 1.2, scale: 2, bitsPerSecond: 1500000 },
};

const SHAPES = [
  { color: '#ff4d5e', size: 18, speed: 1.3, phase: 0, vertical: 0.7 },
  { color: '#4361ee', size: 14, speed: 0.9, phase: 1.7, vertical: 1.1 },
  { color: '#3ddc84', size: 12, speed: 1.7, phase: 3.4, vertical: 1.4 },
  { color: '#ffd23f', size: 10, speed: 1.1, phase: 5.2, vertical: 0.9 },
];

/**
 * Deterministic fake animation used by every export in this harness.
 * Integer, axis-aligned rectangles keep the raster output byte-stable across runs.
 * @param {number} time Animation time in seconds.
 * @param {CanvasRenderingContext2D} ctx Target context at logical harness size.
 * @returns {void}
 */
function renderFrame(time, ctx) {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;

  ctx.fillStyle = '#fdfbf4';
  ctx.fillRect(0, 0, width, height);

  // Static pixel-dot backdrop.
  ctx.fillStyle = '#e9e4d6';
  for (let y = 6; y < height; y += 12) {
    for (let x = 6; x < width; x += 12) {
      ctx.fillRect(x, y, 2, 2);
    }
  }

  for (const shape of SHAPES) {
    const phase = time * shape.speed + shape.phase;
    const margin = 2;
    const travelX = Math.max(0, width - margin * 2 - shape.size);
    const travelY = Math.max(0, height - margin * 2 - shape.size);
    const x = margin + Math.round((0.5 - 0.5 * Math.cos(phase)) * travelX);
    const y = margin + Math.round((0.5 - 0.5 * Math.sin(phase * shape.vertical)) * travelY);
    ctx.fillStyle = shape.color;
    ctx.fillRect(x, y, shape.size, shape.size);
    // Lighter inset square so motion is easy to see.
    ctx.fillStyle = 'rgba(253, 251, 244, 0.55)';
    ctx.fillRect(x + Math.floor(shape.size / 4), y + Math.floor(shape.size / 4), Math.ceil(shape.size / 2), 2);
  }
}

/** @type {{ gif: object|null, png: object|null, video: object|null, errors: string[] }} */
const results = { gif: null, png: null, video: null, errors: [] };

const preview = /** @type {HTMLCanvasElement|null} */ (document.getElementById('preview'));
const progressEl = /** @type {HTMLProgressElement|null} */ (document.getElementById('progress'));
const statusEl = /** @type {HTMLElement|null} */ (document.getElementById('status'));
const resultEl = /** @type {HTMLElement|null} */ (document.getElementById('result'));
const logEl = /** @type {HTMLElement|null} */ (document.getElementById('log'));

/**
 * @param {string} message
 * @returns {void}
 */
function log(message) {
  if (!logEl) return;
  logEl.textContent += `${message}\n`;
}

/**
 * @param {string} message
 * @returns {void}
 */
function setStatus(message) {
  if (statusEl) statusEl.textContent = message;
}

/**
 * @param {number} fraction
 * @returns {void}
 */
function setProgress(fraction) {
  if (progressEl) progressEl.value = Math.max(0, Math.min(1, fraction));
}

/**
 * @param {ArrayBuffer|Uint8Array} bytes
 * @returns {string} base64 text
 */
function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < view.length; offset += chunkSize) {
    binary += String.fromCharCode.apply(null, Array.from(view.subarray(offset, offset + chunkSize)));
  }
  return btoa(binary);
}

/**
 * @param {Blob} blob
 * @returns {Promise<string>} base64 text
 */
async function blobToBase64(blob) {
  return bytesToBase64(await blob.arrayBuffer());
}

/**
 * Decode a blob in the browser to prove it is a real image.
 * @param {Blob} blob
 * @returns {Promise<{width: number, height: number}|null>}
 */
async function decodeImageSize(blob) {
  try {
    if (typeof createImageBitmap !== 'function') return null;
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    if (typeof bitmap.close === 'function') bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/**
 * @param {Blob} blob
 * @param {string} kind
 * @returns {Promise<string>} base64 text
 */
async function saveForManualDownload(blob, kind) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download =
    kind === 'video'
      ? exportFileName('video').replace(/\.webm$/, `.${extensionFromMimeType(blob.type)}`)
      : exportFileName(kind === 'gif' ? 'gif' : 'png');
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return blob.type;
}

/**
 * @param {string} mimeType
 * @returns {'webm'|'mp4'}
 */
function extensionFromMimeType(mimeType) {
  return String(mimeType).toLowerCase().startsWith('video/mp4') ? 'mp4' : 'webm';
}

/**
 * @param {Array<{kind: string, progress: number[], elapsedMs: number, byteLength: number, base64: string}>} runs
 * @returns {void}
 */
function showRunSummary(runs) {
  if (resultEl) resultEl.textContent = runs.map((run) => `${run.kind}: ${run.byteLength} bytes`).join('\n');
}

/**
 * Run the GIF exporter with harness defaults and return automation-friendly output.
 * @param {object} [overrides] Extra `exportGif` options.
 * @returns {Promise<object>}
 */
async function runGif(overrides = {}) {
  const progress = [];
  const startedAt = performance.now();
  setStatus('Rendering + encoding GIF…');
  setProgress(0);
  const blob = await exportGif({
    renderFrame,
    width: CONFIG.width,
    height: CONFIG.height,
    ...CONFIG.gif,
    ...overrides,
    onProgress: (fraction) => {
      progress.push(fraction);
      setProgress(fraction);
    },
  });
  const elapsedMs = Math.round(performance.now() - startedAt);
  const base64 = await blobToBase64(blob);
  const decoded = await decodeImageSize(blob);
  const summary = {
    kind: 'gif',
    byteLength: blob.size,
    type: blob.type,
    base64,
    decoded,
    progress,
    elapsedMs,
    fileName: exportFileName('gif'),
  };
  results.gif = { byteLength: blob.size, type: blob.type, elapsedMs, progress };
  setStatus(`GIF ready — ${blob.size} bytes in ${elapsedMs} ms`);
  log(`GIF: ${blob.size} bytes, type=${blob.type}, decoded=${decoded ? `${decoded.width}x${decoded.height}` : 'n/a'}, ${elapsedMs} ms`);
  return summary;
}

/**
 * Run the PNG exporter with harness defaults.
 * @param {object} [overrides]
 * @returns {Promise<object>}
 */
async function runPng(overrides = {}) {
  const startedAt = performance.now();
  setStatus('Rendering PNG…');
  setProgress(0);
  const blob = await exportPng({
    renderFrame,
    width: CONFIG.width,
    height: CONFIG.height,
    ...CONFIG.png,
    ...overrides,
  });
  const elapsedMs = Math.round(performance.now() - startedAt);
  const base64 = await blobToBase64(blob);
  const decoded = await decodeImageSize(blob);
  const summary = {
    kind: 'png',
    byteLength: blob.size,
    type: blob.type,
    base64,
    decoded,
    elapsedMs,
    fileName: exportFileName('png'),
  };
  results.png = { byteLength: blob.size, type: blob.type, elapsedMs };
  setProgress(1);
  setStatus(`PNG ready — ${blob.size} bytes`);
  log(`PNG: ${blob.size} bytes, decoded=${decoded ? `${decoded.width}x${decoded.height}` : 'n/a'}, ${elapsedMs} ms`);
  return summary;
}

/**
 * Run the video exporter with harness defaults.
 * @param {object} [overrides]
 * @returns {Promise<object>}
 */
async function runVideo(overrides = {}) {
  const progress = [];
  const startedAt = performance.now();
  setStatus('Recording video (real time)…');
  setProgress(0);
  const { blob, mimeType, extension } = await exportVideo({
    renderFrame,
    width: CONFIG.width,
    height: CONFIG.height,
    ...CONFIG.video,
    ...overrides,
    onProgress: (fraction) => {
      progress.push(fraction);
      setProgress(fraction);
    },
  });
  const elapsedMs = Math.round(performance.now() - startedAt);
  const base64 = await blobToBase64(blob);
  const summary = {
    kind: 'video',
    byteLength: blob.size,
    type: blob.type,
    mimeType,
    extension,
    base64,
    progress,
    elapsedMs,
    fileName: `jigglepaint-video-smoke.${extension}`,
  };
  results.video = { byteLength: blob.size, mimeType, extension, elapsedMs, progress };
  setProgress(1);
  setStatus(`Video ready — ${blob.size} bytes (${mimeType})`);
  log(`Video: ${blob.size} bytes, mimeType=${mimeType}, extension=${extension}, ${elapsedMs} ms`);
  return summary;
}

/**
 * Exercise the AbortSignal path: abort during frame rendering and report the rejection.
 * @returns {Promise<{aborted: boolean, name: string|null, message: string|null, progress: number[]}>}
 */
async function runAbortCheck() {
  const controller = new AbortController();
  const progress = [];
  setStatus('Abort check…');
  try {
    await exportGif({
      renderFrame,
      width: CONFIG.width,
      height: CONFIG.height,
      ...CONFIG.gif,
      signal: controller.signal,
      onProgress: (fraction) => {
        progress.push(fraction);
        if (fraction > 0 && !controller.signal.aborted) controller.abort();
      },
    });
    log('Abort check: FAILED — export resolved instead of rejecting');
    return { aborted: false, name: null, message: null, progress };
  } catch (error) {
    const name = error && error.name ? error.name : 'Error';
    const message = error && error.message ? error.message : String(error);
    log(`Abort check: rejected with ${name}: ${message}`);
    return { aborted: true, name, message, progress };
  }
}

// ---------------------------------------------------------------------------
// Manual UI wiring
// ---------------------------------------------------------------------------

/**
 * @param {HTMLButtonElement|null} button
 * @param {() => Promise<unknown>} action
 * @returns {void}
 */
function wireButton(button, action) {
  if (!button) return;
  button.addEventListener('click', async () => {
    const buttons = Array.from(document.querySelectorAll('button'));
    buttons.forEach((other) => {
      other.disabled = true;
    });
    try {
      await action();
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      results.errors.push(message);
      setStatus(`Export failed: ${message}`);
      log(`ERROR: ${message}`);
    } finally {
      buttons.forEach((other) => {
        other.disabled = false;
      });
    }
  });
}

wireButton(/** @type {HTMLButtonElement|null} */ (document.getElementById('btn-gif')), async () => {
  const summary = await runGif();
  await saveForManualDownload(
    new Blob([Uint8Array.from(atob(summary.base64), (character) => character.charCodeAt(0))], { type: 'image/gif' }),
    'gif',
  );
  showRunSummary([summary]);
});

wireButton(/** @type {HTMLButtonElement|null} */ (document.getElementById('btn-png')), async () => {
  const summary = await runPng();
  await saveForManualDownload(
    new Blob([Uint8Array.from(atob(summary.base64), (character) => character.charCodeAt(0))], { type: 'image/png' }),
    'png',
  );
  showRunSummary([summary]);
});

wireButton(/** @type {HTMLButtonElement|null} */ (document.getElementById('btn-video')), async () => {
  const summary = await runVideo();
  const blob = new Blob([Uint8Array.from(atob(summary.base64), (character) => character.charCodeAt(0))], {
    type: summary.type || `video/${summary.extension}`,
  });
  await saveForManualDownload(blob, 'video');
  showRunSummary([summary]);
});

// ---------------------------------------------------------------------------
// Live preview + automation surface
// ---------------------------------------------------------------------------

if (preview) {
  const previewCtx = preview.getContext('2d');
  if (previewCtx) {
    const startedAt = performance.now();
    let lastPaint = -Infinity;
    /** @param {number} now */
    const animate = (now) => {
      if (now - lastPaint > 66) {
        lastPaint = now;
        renderFrame((now - startedAt) / 1000, previewCtx);
      }
      requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);
  }
}

log(`Harness ready — logical ${CONFIG.width}x${CONFIG.height}, video mime: ${getSupportedVideoMimeType() || 'unsupported'}`);

// Automation surface used by tests/export-smoke.mjs and manual debugging.
window.__exportResults = results;
window.__exportHarness = {
  ready: true,
  config: CONFIG,
  renderFrame,
  runGif,
  runPng,
  runVideo,
  runAbortCheck,
  getSupportedVideoMimeType,
  exportFileName,
};
