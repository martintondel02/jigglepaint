#!/usr/bin/env node
/**
 * Browser smoke test for the JigglePaint exporters.
 *
 * Starts the project's static dev server (`scripts/serve.mjs`) on PORT 4181, loads
 * `tests/export-harness.html` in headless Chromium (Playwright), runs real GIF / PNG /
 * video exports through the public contract API, validates the produced bytes in Node,
 * cross-checks with ffprobe when available, and writes the artifacts to
 * `tests/fixtures/export/`.
 *
 * Usage: node tests/export-smoke.mjs
 * Exit code 0 = all checks passed, 1 = at least one failure.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES_DIR = join(ROOT, 'tests', 'fixtures', 'export');
const PORT = Number(process.env.SMOKE_PORT || 4181);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const HARNESS_URL = `${BASE_URL}/tests/export-harness.html`;

const FFMPEG_AVAILABLE = (() => {
  const probe = spawnSync('ffprobe', ['-version'], { encoding: 'utf8' });
  return !probe.error && probe.status === 0;
})();

let passCount = 0;
let failCount = 0;

/**
 * Record and print one pass/fail check.
 * @param {string} name
 * @param {unknown} condition
 * @param {string} [detail]
 * @returns {boolean}
 */
function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (ok) passCount += 1;
  else failCount += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

/**
 * @param {string} title
 * @returns {void}
 */
function section(title) {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(2, 58 - title.length))}`);
}

// ---------------------------------------------------------------------------
// Dev server lifecycle
// ---------------------------------------------------------------------------

/**
 * Spawn `scripts/serve.mjs` and resolve once it reports the listening URL.
 * @returns {Promise<{child: import('node:child_process').ChildProcess}>}
 */
async function startServer() {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(ROOT, 'scripts', 'serve.mjs')], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let settled = false;
    let output = '';
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error(`dev server did not start within 10 s.\n${output}`));
    }, 10000);
    /** @param {Buffer|string} chunk */
    const onOutput = (chunk) => {
      output += chunk.toString();
      if (!settled && output.includes(`:${PORT}`)) {
        settled = true;
        clearTimeout(timer);
        resolvePromise({ child });
      }
    };
    child.stdout.on('data', onOutput);
    child.stderr.on('data', onOutput);
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`dev server exited early with code ${code}.\n${output}`));
    });
  });
}

/**
 * Poll an HTTP URL until it responds OK.
 * @param {string} url
 * @param {number} timeoutMs
 * @returns {Promise<string>}
 */
async function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.text();
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  throw new Error(`server did not serve ${url} within ${timeoutMs} ms (${lastError ? lastError.message : 'no error'})`);
}

/**
 * Stop the dev server, escalating to SIGKILL if needed.
 * @param {{child: import('node:child_process').ChildProcess}|null} server
 * @returns {Promise<void>}
 */
async function stopServer(server) {
  if (!server) return;
  const { child } = server;
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
      resolvePromise(undefined);
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise(undefined);
    });
  });
}

// ---------------------------------------------------------------------------
// GIF byte parser (structural, mirrors tests/unit/export-gif-core.test.mjs)
// ---------------------------------------------------------------------------

/**
 * @param {Buffer} bytes
 * @param {number} offset
 * @returns {number}
 */
function readU16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

/**
 * @param {Buffer} bytes
 * @param {number} offset
 * @param {number} length
 * @returns {string}
 */
function ascii(bytes, offset, length) {
  return bytes.subarray(offset, offset + length).toString('latin1');
}

/**
 * Walk a GIF89a block stream and extract the structure the smoke test asserts on.
 * @param {Buffer} bytes
 * @returns {{ signature: string, width: number, height: number, frames: number, delays: number[], loopCount: number|null, globalColorTableSize: number, trailerOffset: number }}
 */
function parseGif(bytes) {
  if (bytes.length < 13) throw new Error('GIF shorter than the logical screen descriptor');
  const signature = ascii(bytes, 0, 6);
  const width = readU16LE(bytes, 6);
  const height = readU16LE(bytes, 8);
  const packed = bytes[10];
  const globalColorTableSize = packed & 0x80 ? 2 ** ((packed & 0x07) + 1) : 0;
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
        if (bytes[offset] !== 4) throw new Error('malformed graphic control extension');
        delays.push(readU16LE(bytes, offset + 2));
        offset += 6;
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
      if (descriptorPacked & 0x80) offset += 3 * 2 ** ((descriptorPacked & 0x07) + 1);
      offset += 1;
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

  if (trailerOffset === -1) throw new Error('GIF is missing the 0x3B trailer');
  return { signature, width, height, frames, delays, loopCount, globalColorTableSize, trailerOffset };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * @param {number[]} progress
 * @returns {boolean}
 */
function progressLooksGood(progress) {
  if (!Array.isArray(progress) || progress.length === 0) return false;
  if (progress[0] !== 0) return false;
  if (progress[progress.length - 1] !== 1) return false;
  let previous = -1;
  for (const value of progress) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) return false;
    if (value < previous) return false;
    previous = value;
  }
  return true;
}

/**
 * @param {number[]} progress
 * @returns {string}
 */
function progressDetail(progress) {
  if (!Array.isArray(progress) || progress.length === 0) return 'no progress events';
  return `${progress.length} events, ${progress[0].toFixed(2)} → ${progress[progress.length - 1].toFixed(2)}`;
}

/**
 * Poll a synchronous predicate until it is truthy or the timeout expires.
 * @param {() => boolean} predicate
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
async function waitUntil(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  return predicate();
}

/**
 * Run ffprobe and return its parsed output.
 * @param {string[]} args
 * @returns {{ ok: boolean, stdout: string, stderr: string }}
 */
function runFfprobe(args) {
  if (!FFMPEG_AVAILABLE) return { ok: false, stdout: '', stderr: 'ffprobe unavailable' };
  const result = spawnSync('ffprobe', ['-v', 'error', ...args], { encoding: 'utf8', timeout: 30000 });
  return {
    ok: result.status === 0,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  };
}

/**
 * @param {string} output ffprobe default=noprint_wrappers=1 output
 * @returns {Record<string, string>}
 */
function parseFfprobeOutput(output) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const line of output.split('\n')) {
    const separator = line.indexOf('=');
    if (separator === -1) continue;
    values[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return values;
}

/**
 * Load the harness page and wait until its module has initialised.
 * @param {import('playwright').Page} page
 * @returns {Promise<void>}
 */
async function gotoHarness(page) {
  await page.goto(HARNESS_URL, { waitUntil: 'load', timeout: 15000 });
  await page.waitForFunction(() => window.__exportHarness && window.__exportHarness.ready === true, null, {
    timeout: 15000,
  });
}

/**
 * Evaluate in the page with a hard timeout so a broken exporter cannot hang CI.
 * @param {import('playwright').Page} page
 * @param {() => Promise<any>} fn
 * @param {number} timeoutMs
 * @param {string} label
 * @returns {Promise<any>}
 */
async function evaluateWithTimeout(page, fn, timeoutMs, label) {
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let timer;
  try {
    return await Promise.race([
      page.evaluate(fn),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Main flow
// ---------------------------------------------------------------------------

/**
 * @returns {Promise<number>} process exit code
 */
async function main() {
  await mkdir(FIXTURES_DIR, { recursive: true });
  const startedAt = Date.now();
  console.log(`export smoke test — ${ROOT}`);

  section('Dev server');
  const server = await startServer();
  try {
    await waitForServer(HARNESS_URL, 10000);
    check('server: static dev server serves the harness', true, HARNESS_URL);

    /** @type {import('playwright').Browser|undefined} */
    let browser;
    try {
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext();
      /** @type {import('playwright').Page[]} */
      const pageErrors = [];
      /** @type {string[]} */
      const consoleErrors = [];
      const page = await context.newPage();
      page.on('pageerror', (error) => pageErrors.push(error));
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      /** @type {import('playwright').Worker[]} */
      const workers = [];
      page.on('worker', (worker) => workers.push(worker));

      section('Harness');
      await gotoHarness(page);
      check('harness: module loaded, no errors so far', pageErrors.length === 0, HARNESS_URL);
      const config = await page.evaluate(() => window.__exportHarness.config);
      const gifOutWidth = config.width * config.gif.scale;
      const gifOutHeight = config.height * config.gif.scale;
      const expectedGifFrames = Math.max(1, Math.round(config.gif.fps * config.gif.duration));
      const pngOutWidth = config.width * config.png.scale;
      const pngOutHeight = config.height * config.png.scale;
      const videoOutWidth = config.width * config.video.scale;
      const videoOutHeight = config.height * config.video.scale;
      check(
        'config: logical size and gif output size',
        config.width > 0 && config.gif.scale >= 1,
        `${config.width}x${config.height} logical → ${gifOutWidth}x${gifOutHeight} GIF`,
      );

      const videoMimeType = await page.evaluate(() => window.__exportHarness.getSupportedVideoMimeType());
      check(
        'video: MediaRecorder mime negotiated',
        typeof videoMimeType === 'string' && videoMimeType.startsWith('video/'),
        String(videoMimeType),
      );

      section('GIF export');
      const gifRunA = await evaluateWithTimeout(
        page,
        () => window.__exportHarness.runGif(),
        60000,
        'GIF export',
      );
      const gifBytesA = Buffer.from(gifRunA.base64, 'base64');
      check(
        'gif: produced bytes',
        gifBytesA.length > 0 && gifBytesA.length === gifRunA.byteLength,
        `${gifBytesA.length} bytes in ${gifRunA.elapsedMs} ms`,
      );
      check('gif: MIME type', gifRunA.type === 'image/gif', gifRunA.type);
      let parsedGif = null;
      try {
        parsedGif = parseGif(gifBytesA);
        check('gif: parses structurally', true);
      } catch (error) {
        check('gif: parses structurally', false, error instanceof Error ? error.message : String(error));
      }
      if (parsedGif) {
        check('gif: signature is GIF89a', parsedGif.signature === 'GIF89a', parsedGif.signature);
        check(
          'gif: logical screen size matches logical×scale',
          parsedGif.width === gifOutWidth && parsedGif.height === gifOutHeight,
          `${parsedGif.width}x${parsedGif.height} (expected ${gifOutWidth}x${gifOutHeight})`,
        );
        check(
          'gif: image descriptor count matches fps×duration',
          parsedGif.frames === expectedGifFrames,
          `${parsedGif.frames} frames (expected ${expectedGifFrames})`,
        );
        check(
          'gif: infinite loop (NETSCAPE loop count 0)',
          parsedGif.loopCount === 0,
          String(parsedGif.loopCount),
        );
        check(
          'gif: 12 fps delays are 8 centiseconds',
          parsedGif.delays.length === expectedGifFrames && parsedGif.delays.every((delay) => delay === 8),
          parsedGif.delays.join(','),
        );
        check('gif: trailer 0x3B is the final byte', gifBytesA[gifBytesA.length - 1] === 0x3b);
      }
      check('gif: progress ran 0 → 1', progressLooksGood(gifRunA.progress), progressDetail(gifRunA.progress));
      check(
        'gif: browser decodes the export',
        Boolean(gifRunA.decoded) && gifRunA.decoded.width === gifOutWidth && gifRunA.decoded.height === gifOutHeight,
        JSON.stringify(gifRunA.decoded),
      );
      const gifPath = join(FIXTURES_DIR, 'smoke.gif');
      await writeFile(gifPath, gifBytesA);
      check('gif: fixture written', true, gifPath);

      const gifRunB = await evaluateWithTimeout(
        page,
        () => window.__exportHarness.runGif(),
        60000,
        'GIF export (determinism run)',
      );
      const gifBytesB = Buffer.from(gifRunB.base64, 'base64');
      check(
        'gif: two runs produce identical bytes',
        gifBytesA.length === gifBytesB.length && gifBytesA.equals(gifBytesB),
        `${gifBytesA.length} vs ${gifBytesB.length} bytes`,
      );

      const workerObserved = await waitUntil(() => workers.length > 0, 3000);
      check('gif: module worker was used', workerObserved, `${workers.length} worker(s) observed`);

      section('GIF main-thread fallback');
      const fallbackPage = await context.newPage();
      fallbackPage.on('pageerror', (error) => pageErrors.push(error));
      await fallbackPage.addInitScript(() => {
        // Break Worker construction so gif.js exercises its graceful main-thread fallback.
        Object.defineProperty(window, 'Worker', {
          configurable: true,
          writable: true,
          value: function BlockedWorker() {
            throw new Error('export-smoke: Worker disabled on purpose');
          },
        });
      });
      await gotoHarness(fallbackPage);
      const fallbackRun = await evaluateWithTimeout(
        fallbackPage,
        () => window.__exportHarness.runGif(),
        120000,
        'GIF fallback export',
      );
      const fallbackBytes = Buffer.from(fallbackRun.base64, 'base64');
      let fallbackParsed = null;
      try {
        fallbackParsed = parseGif(fallbackBytes);
      } catch {
        fallbackParsed = null;
      }
      check(
        'gif fallback: still produces a valid GIF',
        Boolean(fallbackParsed) && fallbackParsed.frames === expectedGifFrames,
        fallbackParsed ? `${fallbackParsed.frames} frames` : 'could not parse',
      );
      check(
        'gif fallback: bytes identical to worker path',
        fallbackBytes.length === gifBytesA.length && fallbackBytes.equals(gifBytesA),
        `${fallbackBytes.length} vs ${gifBytesA.length} bytes`,
      );
      await fallbackPage.close();

      section('Abort handling');
      const abortResult = await evaluateWithTimeout(
        page,
        () => window.__exportHarness.runAbortCheck(),
        60000,
        'Abort check',
      );
      check(
        'gif: AbortSignal rejects with DOMException AbortError',
        abortResult.aborted === true && abortResult.name === 'AbortError',
        JSON.stringify({ aborted: abortResult.aborted, name: abortResult.name, message: abortResult.message }),
      );

      section('PNG export');
      const pngRun = await evaluateWithTimeout(page, () => window.__exportHarness.runPng(), 60000, 'PNG export');
      const pngBytes = Buffer.from(pngRun.base64, 'base64');
      check(
        'png: produced bytes',
        pngBytes.length > 0 && pngBytes.length === pngRun.byteLength,
        `${pngBytes.length} bytes in ${pngRun.elapsedMs} ms`,
      );
      check('png: MIME type', pngRun.type === 'image/png', pngRun.type);
      const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      check(
        'png: signature bytes',
        pngMagic.every((byte, index) => pngBytes[index] === byte),
        pngBytes.subarray(0, 8).toString('hex'),
      );
      const pngIhdrWidth = pngBytes.readUInt32BE(16);
      const pngIhdrHeight = pngBytes.readUInt32BE(20);
      check(
        'png: IHDR size matches logical×scale',
        pngIhdrWidth === pngOutWidth && pngIhdrHeight === pngOutHeight,
        `${pngIhdrWidth}x${pngIhdrHeight}`,
      );
      check(
        'png: browser decodes the export',
        Boolean(pngRun.decoded) && pngRun.decoded.width === pngOutWidth && pngRun.decoded.height === pngOutHeight,
        JSON.stringify(pngRun.decoded),
      );
      const pngPath = join(FIXTURES_DIR, 'smoke.png');
      await writeFile(pngPath, pngBytes);
      check('png: fixture written', true, pngPath);

      section('Video export');
      const videoRun = await evaluateWithTimeout(
        page,
        () => window.__exportHarness.runVideo(),
        120000,
        'Video export',
      );
      const videoBytes = Buffer.from(videoRun.base64, 'base64');
      check(
        'video: produced bytes',
        videoBytes.length > 1000 && videoBytes.length === videoRun.byteLength,
        `${videoBytes.length} bytes in ${videoRun.elapsedMs} ms`,
      );
      check(
        'video: mime type and extension agree',
        typeof videoRun.mimeType === 'string' &&
          videoRun.mimeType.startsWith('video/') &&
          ['webm', 'mp4'].includes(videoRun.extension) &&
          (videoRun.mimeType.startsWith('video/mp4') ? videoRun.extension === 'mp4' : videoRun.extension === 'webm'),
        `${videoRun.mimeType} → .${videoRun.extension}`,
      );
      if (videoRun.extension === 'webm') {
        check(
          'video: EBML/WebM magic bytes',
          videoBytes[0] === 0x1a && videoBytes[1] === 0x45 && videoBytes[2] === 0xdf && videoBytes[3] === 0xa3,
          videoBytes.subarray(0, 4).toString('hex'),
        );
      } else {
        check(
          'video: MP4 ftyp box',
          videoBytes.subarray(4, 8).toString('latin1') === 'ftyp',
          `box=${videoBytes.subarray(4, 8).toString('latin1')} header=${videoBytes.subarray(0, 12).toString('hex')}`,
        );
      }
      check(
        'video: real-time capture lasted roughly the requested duration',
        videoRun.elapsedMs >= config.video.duration * 1000 * 0.9,
        `${videoRun.elapsedMs} ms for ${config.video.duration}s`,
      );
      check('video: progress ran 0 → 1', progressLooksGood(videoRun.progress), progressDetail(videoRun.progress));
      const videoPath = join(FIXTURES_DIR, `smoke.${videoRun.extension}`);
      await writeFile(videoPath, videoBytes);
      check('video: fixture written', true, videoPath);

      section('ffprobe cross-checks');
      if (FFMPEG_AVAILABLE) {
        const gifProbe = runFfprobe([
          '-count_frames',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=nb_read_frames,width,height',
          '-of',
          'default=noprint_wrappers=1',
          gifPath,
        ]);
        const gifProbeValues = parseFfprobeOutput(gifProbe.stdout);
        console.log(`ffprobe[gif] ${gifProbe.stdout.replace(/\n/g, ' ')}`);
        check(
          'ffprobe: GIF decodes with the expected frame count',
          gifProbe.ok && Number(gifProbeValues.nb_read_frames) === expectedGifFrames,
          `${gifProbeValues.nb_read_frames || '?'} frames`,
        );

        const pngProbe = runFfprobe([
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=codec_name,width,height',
          '-of',
          'default=noprint_wrappers=1',
          pngPath,
        ]);
        const pngProbeValues = parseFfprobeOutput(pngProbe.stdout);
        console.log(`ffprobe[png] ${pngProbe.stdout.replace(/\n/g, ' ')}`);
        check(
          'ffprobe: PNG decodes with the expected size',
          pngProbe.ok &&
            Number(pngProbeValues.width) === pngOutWidth &&
            Number(pngProbeValues.height) === pngOutHeight,
          `${pngProbeValues.width || '?'}x${pngProbeValues.height || '?'}`,
        );

        const videoProbe = runFfprobe([
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=codec_name,width,height:format=format_name,duration',
          '-of',
          'default=noprint_wrappers=1',
          videoPath,
        ]);
        const videoProbeValues = parseFfprobeOutput(videoProbe.stdout);
        console.log(`ffprobe[video] ${videoProbe.stdout.replace(/\n/g, ' ')}`);
        const probedDuration = Number(videoProbeValues.duration);
        check(
          'ffprobe: video decodes with a video stream and plausible duration',
          videoProbe.ok &&
            Boolean(videoProbeValues.codec_name) &&
            Number(videoProbeValues.width) === videoOutWidth &&
            probedDuration >= config.video.duration * 0.5 &&
            probedDuration <= config.video.duration + 2,
          `codec=${videoProbeValues.codec_name || '?'} ${videoProbeValues.width || '?'}x${videoProbeValues.height || '?'} duration=${videoProbeValues.duration || '?'}`,
        );
      } else {
        console.log('SKIP  ffprobe cross-checks — ffprobe not available on PATH');
      }

      section('Browser hygiene');
      check(
        'page: no uncaught JS errors during any export',
        pageErrors.length === 0,
        pageErrors.map((error) => (error instanceof Error ? error.message : String(error))).join(' | '),
      );
      check('page: no console errors during any export', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
      const resultSummary = await page.evaluate(() => window.__exportResults);
      check(
        'page: window.__exportResults populated (gif/png/video)',
        Boolean(resultSummary.gif) && Boolean(resultSummary.png) && Boolean(resultSummary.video),
        JSON.stringify({
          gif: resultSummary.gif && resultSummary.gif.byteLength,
          png: resultSummary.png && resultSummary.png.byteLength,
          video: resultSummary.video && resultSummary.video.byteLength,
        }),
      );

      section('Artifacts');
      console.log(`GIF   ${gifPath} (${gifBytesA.length} bytes)`);
      console.log(`PNG   ${pngPath} (${pngBytes.length} bytes)`);
      console.log(`VIDEO ${videoPath} (${videoBytes.length} bytes)`);
    } finally {
      if (browser) await browser.close();
    }
  } finally {
    await stopServer(server);
  }

  const total = passCount + failCount;
  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log('');
  if (failCount === 0) {
    console.log(`SMOKE PASS — ${passCount}/${total} checks passed in ${elapsedSeconds}s`);
    return 0;
  }
  console.log(`SMOKE FAIL — ${failCount}/${total} checks failed in ${elapsedSeconds}s`);
  return 1;
}

main()
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error) => {
    console.error('');
    console.error('SMOKE FAIL — unexpected error');
    console.error(error);
    process.exitCode = 1;
  });
