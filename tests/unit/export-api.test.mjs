/**
 * Unit tests for the exporters' argument validation and the file-name helper.
 *
 * The browser exporters (`gif.js`, `video.js`, `png.js`) are browser modules, but
 * importing them in Node is side-effect free and argument validation happens before
 * any DOM access, so it can be covered here without a browser.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { exportFileName } from '../../src/export/filename.js';
import { exportGif } from '../../src/export/gif.js';
import { exportPng } from '../../src/export/png.js';
import { exportVideo, getSupportedVideoMimeType } from '../../src/export/video.js';

/** @returns {void} */
function noopRenderFrame() {}

describe('exportFileName', () => {
  it('formats a deterministic local timestamp without colons', () => {
    const date = new Date(2026, 11, 7, 22, 51, 30);
    assert.equal(exportFileName('gif', date), 'jigglepaint-gif-20261207-225130.gif');
    assert.equal(exportFileName('gif', date), exportFileName('gif', date));
    assert.ok(!exportFileName('gif', date).includes(':'));
  });

  it('pads every date/time component to two digits', () => {
    assert.equal(
      exportFileName('png', new Date(2026, 0, 2, 3, 4, 5)),
      'jigglepaint-png-20260102-030405.png',
    );
  });

  it('maps every supported kind to its file extension', () => {
    const date = new Date(2026, 11, 7, 22, 51, 30);
    assert.equal(exportFileName('gif', date), 'jigglepaint-gif-20261207-225130.gif');
    assert.equal(exportFileName('video', date), 'jigglepaint-video-20261207-225130.webm');
    assert.equal(exportFileName('png', date), 'jigglepaint-png-20261207-225130.png');
    assert.equal(exportFileName('project', date), 'jigglepaint-project-20261207-225130.json');
  });

  it('defaults to the current time and matches the documented shape', () => {
    assert.match(exportFileName('gif'), /^jigglepaint-gif-\d{8}-\d{6}\.gif$/);
  });

  it('rejects unknown kinds and invalid dates', () => {
    assert.throws(() => exportFileName(/** @type {any} */ ('jpeg')), /kind must be one of/);
    assert.throws(() => exportFileName(/** @type {any} */ (null)), /kind must be one of/);
    assert.throws(() => exportFileName('gif', /** @type {any} */ (new Date('not a date'))), TypeError);
    assert.throws(() => exportFileName('gif', /** @type {any} */ ('2026-12-07')), TypeError);
  });
});

describe('browser exporter validation (runs without a DOM)', () => {
  it('exportGif rejects missing/invalid options before touching the DOM', async () => {
    await assert.rejects(exportGif(/** @type {any} */ (undefined)), /options object is required/);
    await assert.rejects(exportGif(/** @type {any} */ ({})), /renderFrame must be a function/);
    await assert.rejects(
      exportGif({ renderFrame: noopRenderFrame, width: 0, height: 4 }),
      /width must be a positive integer/,
    );
    await assert.rejects(
      exportGif({ renderFrame: noopRenderFrame, width: 4, height: 4, fps: 0 }),
      /fps must be a positive finite number/,
    );
    await assert.rejects(
      exportGif({ renderFrame: noopRenderFrame, width: 4, height: 4, duration: -1 }),
      /duration must be a positive finite number/,
    );
    await assert.rejects(
      exportGif({ renderFrame: noopRenderFrame, width: 4, height: 4, scale: 5 }),
      /scale must be an integer between 1 and 4/,
    );
    await assert.rejects(
      exportGif({ renderFrame: noopRenderFrame, width: 4, height: 4, maxColors: 400 }),
      /maxColors must be an integer between 2 and 256/,
    );
    await assert.rejects(
      exportGif({ renderFrame: noopRenderFrame, width: 4, height: 4, onProgress: 1 }),
      /onProgress must be a function/,
    );
    await assert.rejects(
      exportGif({ renderFrame: noopRenderFrame, width: 4, height: 4, signal: {} }),
      /signal must be an AbortSignal/,
    );
  });

  it('exportPng validates its options', async () => {
    await assert.rejects(exportPng(/** @type {any} */ (undefined)), /options object is required/);
    await assert.rejects(exportPng(/** @type {any} */ ({})), /renderFrame must be a function/);
    await assert.rejects(
      exportPng({ renderFrame: noopRenderFrame, width: 4, height: 4, scale: 0 }),
      /scale must be an integer between 1 and 4/,
    );
    await assert.rejects(
      exportPng({ renderFrame: noopRenderFrame, width: 4, height: 4, time: Number.NaN }),
      /time must be a finite number/,
    );
  });

  it('exportVideo validates its options', async () => {
    await assert.rejects(exportVideo(/** @type {any} */ (undefined)), /options object is required/);
    await assert.rejects(exportVideo(/** @type {any} */ ({})), /renderFrame must be a function/);
    await assert.rejects(
      exportVideo({ renderFrame: noopRenderFrame, width: 4, height: 4, bitsPerSecond: 0 }),
      /bitsPerSecond must be a positive finite number/,
    );
  });

  it('getSupportedVideoMimeType returns null where MediaRecorder is missing', () => {
    assert.equal(typeof MediaRecorder, 'undefined');
    assert.equal(getSupportedVideoMimeType(), null);
  });

  it('exportVideo throws a clear unsupported-browser error', async () => {
    await assert.rejects(
      exportVideo({ renderFrame: noopRenderFrame, width: 4, height: 4 }),
      /video capture is not supported in this browser/,
    );
  });
});
