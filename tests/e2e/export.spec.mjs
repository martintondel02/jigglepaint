/**
 * Export specs — exercise the real export UI where practical, plus the
 * `window.__jiggle.export*` hooks for precise option coverage, and validate the
 * downloaded bytes structurally (GIF/PNG parsers) and with ffprobe.
 *
 * Artifacts are saved to tests/e2e/downloads/ and attached to the HTML report.
 *
 * @see docs/CONTRACTS.md — export API contracts.
 */
import { test, expect } from 'playwright/test';
import { rename } from 'node:fs/promises';
import {
  attachConsoleCollector,
  attachFile,
  attachJSON,
  captureBlobDownload,
  captureHookVideoExport,
  captureUIExport,
  countVideoFrames,
  detectVideoFormat,
  expectExportFilename,
  ffprobe,
  findVideoStream,
  getProject,
  mediaDurationSeconds,
  openApp,
  parseGif,
  parsePng,
  readFileBytes,
  saveDownload,
  whenIdle,
} from './helpers.mjs';

/**
 * Seed deterministic artwork through the contract hook (drawing itself is covered
 * by paint.spec.mjs; here we only need content so exports are non-blank).
 * @param {import('playwright/test').Page} page
 */
async function seedArtwork(page) {
  await page.evaluate(() => {
    const api = window.__jiggle;
    api.addTestStroke({
      points: [[60, 90], [130, 110], [200, 80]],
      color: '#ff4d5e',
      brush: 'scribble',
      size: 6,
    });
    api.addTestStroke({
      points: [[70, 170], [150, 150], [230, 180]],
      color: '#2ec4b6',
      brush: 'marker',
      size: 8,
    });
    api.addTestStroke({
      points: [[90, 250], [160, 230], [250, 255]],
      color: '#ffd23f',
      brush: 'spray',
      size: 7,
    });
  });
  await whenIdle(page);
}

test.describe('JigglePaint exports', () => {
  test.describe.configure({ timeout: 180_000 });

  test('PNG export via the real UI button produces a valid PNG', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    await seedArtwork(page);

    const { download, via } = await captureUIExport(page, 'png');
    const filename = expectExportFilename(download, 'png');
    const file = await saveDownload(download, 'ui-export.png');
    const bytes = await readFileBytes(file);
    const png = parsePng(bytes);
    const project = await getProject(page);
    const scale = png.width / project.width;
    expect(
      Number.isInteger(scale) && scale >= 1 && scale <= 4,
      `PNG width ${png.width}px is not an integer 1..4x scale of logical width ${project.width}px`,
    ).toBe(true);
    expect(png.height, 'PNG height should match the exported scale').toBe(project.height * scale);

    // v0.4.0: the native "export ready" sheet exists in the static DOM but must
    // remain closed on the web; the web export path is a normal browser download.
    const resultDialog = page.locator('#export-result-dialog');
    await expect(resultDialog, '#export-result-dialog should exist in the web build').toHaveCount(1);
    await expect(
      resultDialog,
      'the native export result sheet must stay closed after a web export (browser downloads instead)',
    ).toBeHidden();
    expect(
      await page.evaluate(() => document.getElementById('export-result-dialog').open),
      'the native export result dialog must not open on web',
    ).toBe(false);
    expect(
      await page.evaluate(() => window.__jiggle.isNative()),
      '__jiggle.isNative() must be false in the browser',
    ).toBe(false);
    expect(filename, 'web export must use the browser download filename contract').toMatch(
      /^jigglepaint-png-\d{8}-\d{6}\.png$/i,
    );

    await attachJSON(test.info(), 'png-header', { filename, via, bytes: bytes.length, png });
    await attachFile(test.info(), 'ui-export.png', file, 'image/png');
    console.log(
      `[evidence] PNG ${png.width}x${png.height} ${bytes.length}B (via ${via} UI) filename=${filename} file=${file}`,
    );
    consoleCollector.assertClean('during PNG export');
  });

  test('GIF export via the real UI button is an animated GIF89a with >= 2 frames', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    await seedArtwork(page);

    const { download, via } = await captureUIExport(page, 'gif');
    const filename = expectExportFilename(download, 'gif');
    const file = await saveDownload(download, 'ui-export.gif');
    const bytes = await readFileBytes(file);
    const gif = parseGif(bytes);
    expect(gif.signature, 'GIF must use the GIF89a variant required by the contract').toBe('GIF89a');
    expect(gif.frames, 'GIF must contain at least two animation frames').toBeGreaterThanOrEqual(2);
    expect(gif.loop, 'GIF must loop forever (NETSCAPE loop count 0)').toBe(0);

    const project = await getProject(page);
    const scale = gif.width / project.width;
    expect(
      Number.isInteger(scale) && scale >= 1 && scale <= 4,
      `GIF width ${gif.width}px is not an integer 1..4x scale of logical width ${project.width}px`,
    ).toBe(true);
    expect(gif.height, 'GIF height should match the exported scale').toBe(project.height * scale);

    const probe = await ffprobe(file);
    const stream = findVideoStream(probe);
    expect(stream, 'ffprobe found no video stream in the exported GIF').toBeTruthy();
    const nbFrames = Number(stream.nb_frames || 0);
    const ffprobeFrames = nbFrames > 0 ? nbFrames : await countVideoFrames(file);
    expect(
      ffprobeFrames,
      `ffprobe frame count (nb_frames=${JSON.stringify(stream.nb_frames)}, counted=${ffprobeFrames}) ` +
        'must be at least 2 — falling back to the 0x2C image-separator parser gave ' +
        `${gif.frames} frames`,
    ).toBeGreaterThanOrEqual(2);

    await attachJSON(test.info(), 'gif-probe', {
      filename,
      via,
      bytes: bytes.length,
      gif: {
        signature: gif.signature,
        width: gif.width,
        height: gif.height,
        frames: gif.frames,
        loop: gif.loop,
        delays: gif.delays,
      },
      ffprobeFrames,
      ffprobeDuration: probe.format?.duration ?? null,
    });
    await attachFile(test.info(), 'ui-export.gif', file, 'image/gif');
    console.log(
      `[evidence] GIF ${gif.width}x${gif.height} frames=${gif.frames} loop=${gif.loop} ` +
        `delays=${JSON.stringify(gif.delays)} ffprobeFrames=${ffprobeFrames} ${bytes.length}B ` +
        `(via ${via} UI) filename=${filename} file=${file}`,
    );
    consoleCollector.assertClean('during GIF export');
  });

  test('GIF hook honours fps/duration/scale and writes the contract frame delays', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    await seedArtwork(page);

    const download = await captureBlobDownload(page, {
      hook: 'exportGif',
      opts: { fps: 10, duration: 1, maxColors: 64, scale: 2 },
      suggestedName: 'jigglepaint-gif-hook.gif',
    });
    const file = await saveDownload(download, 'hook-export.gif');
    const bytes = await readFileBytes(file);
    const gif = parseGif(bytes);
    const project = await getProject(page);

    expect(gif.width, 'explicit scale:2 must be honoured').toBe(project.width * 2);
    expect(gif.height, 'explicit scale:2 must be honoured').toBe(project.height * 2);
    expect(
      gif.frames,
      'frameCount should be max(1, round(fps*duration)) = 10 for fps=10, duration=1',
    ).toBe(10);
    expect(
      [...new Set(gif.delays)],
      'every frame delay should be round(1000/fps)=100ms => 10 centiseconds',
    ).toEqual([10]);
    expect(gif.loop, 'GIF must loop forever').toBe(0);

    await attachJSON(test.info(), 'gif-hook-structure', {
      bytes: bytes.length,
      gif: { width: gif.width, height: gif.height, frames: gif.frames, loop: gif.loop, delays: gif.delays },
    });
    await attachFile(test.info(), 'hook-export.gif', file, 'image/gif');
    console.log(
      `[evidence] GIF hook ${gif.width}x${gif.height} frames=${gif.frames} ` +
        `delays=${JSON.stringify(gif.delays)} loop=${gif.loop} ${bytes.length}B file=${file}`,
    );
    consoleCollector.assertClean('during hook GIF export');
  });

  test('video export via the real UI button is a playable WebM/MP4 over 0.5s', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    await seedArtwork(page);

    const { download, via } = await captureUIExport(page, 'video');
    const filename = expectExportFilename(download, 'video');
    const staged = await saveDownload(download, 'ui-export.recording');
    const bytes = await readFileBytes(staged);
    const format = detectVideoFormat(bytes);
    const extension = format === 'webm' ? 'webm' : 'mp4';
    const file = staged.replace(/ui-export\.recording$/, `ui-export.${extension}`);
    await rename(staged, file);

    const probe = await ffprobe(file);
    const stream = findVideoStream(probe);
    expect(stream, 'ffprobe found no video stream in the exported video').toBeTruthy();
    const duration = await mediaDurationSeconds(file, probe);
    expect(
      duration,
      `ffprobe could not determine a duration for ${file}; format.duration=${JSON.stringify(
        probe.format?.duration,
      )} stream.duration=${JSON.stringify(stream.duration)}`,
    ).toEqual(expect.any(Number));
    expect(duration, `video duration ${duration}s should be > 0.5s`).toBeGreaterThan(0.5);

    const project = await getProject(page);
    if (Number.isFinite(Number(stream.width)) && Number(stream.width) > 0) {
      const scale = Number(stream.width) / project.width;
      expect(
        Number.isInteger(scale) && scale >= 1 && scale <= 4,
        `video width ${stream.width}px is not an integer 1..4x scale of logical width ${project.width}px`,
      ).toBe(true);
    }

    await attachJSON(test.info(), 'video-ui-probe', {
      filename,
      via,
      format,
      bytes: bytes.length,
      duration,
      stream: {
        codec_name: stream.codec_name,
        width: stream.width,
        height: stream.height,
        duration: stream.duration,
      },
      formatDuration: probe.format?.duration ?? null,
    });
    await attachFile(test.info(), `ui-export.${extension}`, file, `video/${extension}`);
    console.log(
      `[evidence] video (via ${via} UI) format=${format} codec=${stream.codec_name} ` +
        `duration=${duration}s ${stream.width}x${stream.height} ${bytes.length}B ` +
        `filename=${filename} file=${file}`,
    );
    consoleCollector.assertClean('during UI video export');
  });

  test('exportVideo hook returns {blob,mimeType,extension} with a playable video > 0.5s', async ({
    page,
  }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    await seedArtwork(page);

    const { download, meta } = await captureHookVideoExport(page, {
      opts: { duration: 1.5, fps: 15, scale: 2 },
    });
    expect(meta.type, 'blob.type should be a video mime type').toMatch(/^video\//);
    expect(meta.mimeType, 'exporter must report a negotiated mimeType').toMatch(/^video\//);
    expect(['webm', 'mp4'], `unexpected extension ${JSON.stringify(meta.extension)}`).toContain(
      meta.extension,
    );
    expect(meta.size, 'exported video blob should not be empty').toBeGreaterThan(1_000);

    const file = await saveDownload(download, `hook-export.${meta.extension}`);
    const bytes = await readFileBytes(file);
    const format = detectVideoFormat(bytes);
    expect(format, 'container magic must match the reported extension').toBe(meta.extension);

    const probe = await ffprobe(file);
    const stream = findVideoStream(probe);
    expect(stream, 'ffprobe found no video stream in the hook-exported video').toBeTruthy();
    const duration = await mediaDurationSeconds(file, probe);
    expect(Number.isFinite(duration), 'could not determine video duration').toBe(true);
    expect(duration, `video duration ${duration}s should be > 0.5s`).toBeGreaterThan(0.5);

    const project = await getProject(page);
    if (Number.isFinite(Number(stream.width)) && Number(stream.width) > 0) {
      expect(Number(stream.width), 'explicit scale:2 must be honoured for video width').toBe(
        project.width * 2,
      );
      expect(Number(stream.height), 'explicit scale:2 must be honoured for video height').toBe(
        project.height * 2,
      );
    }

    await attachJSON(test.info(), 'video-hook-probe', {
      meta,
      file,
      format,
      duration,
      stream: {
        codec_name: stream.codec_name,
        width: stream.width,
        height: stream.height,
        duration: stream.duration,
      },
      formatDuration: probe.format?.duration ?? null,
    });
    await attachFile(test.info(), `hook-export.${meta.extension}`, file, `video/${meta.extension}`);
    console.log(
      `[evidence] video hook mime=${meta.mimeType} ext=${meta.extension} format=${format} ` +
        `codec=${stream.codec_name} duration=${duration}s ${stream.width}x${stream.height} ` +
        `${meta.size}B file=${file}`,
    );
    consoleCollector.assertClean('during hook video export');
  });
});
