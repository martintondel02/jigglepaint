/**
 * Smoke specs — the app boots, exposes the `window.__jiggle` contract hooks, renders
 * its shell, and advertises the contract palette/brushes with visible selection state.
 *
 * @see docs/CONTRACTS.md
 */
import { test, expect } from 'playwright/test';
import {
  APP_VERSION,
  BRUSH_IDS,
  PALETTE,
  attachConsoleCollector,
  brushButtons,
  expectNoHorizontalOverflow,
  getProject,
  getState,
  openApp,
  paletteSwatches,
  resolveCanvas,
  resolvePrimaryControls,
  screenshot,
  selectColor,
  selectBrush,
  selectedBrushIds,
  selectedPaletteColors,
  setSliderValue,
  togglePlayPause,
  whenIdle,
} from './helpers.mjs';

const REQUIRED_HOOKS = [
  'getProject',
  'getState',
  'setColor',
  'setBrush',
  'setTool',
  'setPlaying',
  'setWiggle',
  'setSpeed',
  'addTestStroke',
  'clear',
  'undo',
  'redo',
  'whenIdle',
  'exportGif',
  'exportVideo',
  'exportPng',
  'isNative',
];

test.describe('JigglePaint smoke', () => {
  test('boots, exposes the __jiggle hook contract, and shows branding', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    await expect(page).toHaveTitle(/jiggle\s*paint/i);
    const brand = page.locator('.brand-name, [data-testid="brand"]').first();
    await expect(brand, 'JigglePaint branding should be visible in the header').toBeVisible();
    await expect(brand).toContainText(/jiggle\s*paint/i);

    const hooks = await page.evaluate((required) => {
      const api = window.__jiggle || {};
      return {
        ready: api.ready === true,
        version: api.version,
        missing: required.filter((key) => typeof api[key] !== 'function'),
        isNative: typeof api.isNative === 'function' ? api.isNative() : null,
        capacitorBridge: typeof window.Capacitor,
        bodyText: document.body.innerText.slice(0, 300),
      };
    }, REQUIRED_HOOKS);
    expect(
      hooks.ready,
      `window.__jiggle.ready is not true; page text: ${JSON.stringify(hooks.bodyText)}`,
    ).toBe(true);
    expect(hooks.version, 'window.__jiggle.version should match package version').toBe(APP_VERSION);
    expect(hooks.missing, `Missing __jiggle hook functions: ${hooks.missing.join(', ')}`).toEqual([]);
    // v0.3.0: the same build runs in a browser and in the Capacitor shell. A plain
    // browser must never take the native share/filesystem path.
    expect(
      hooks.isNative,
      'window.__jiggle.isNative() must be false in a normal browser',
    ).toBe(false);
    expect(
      hooks.capacitorBridge,
      'window.Capacitor (Capacitor bridge) should not exist in a plain browser',
    ).toBe('undefined');

    // The service worker must still register on the web build (it is skipped only
    // inside the native shell, which is already fully offline).
    const serviceWorkerRegistered = await page
      .waitForFunction(
        async () => {
          if (!('serviceWorker' in navigator)) return false;
          const registrations = await navigator.serviceWorker.getRegistrations();
          return registrations.some((registration) =>
            [registration.active, registration.installing, registration.waiting].some(
              (worker) => typeof worker?.scriptURL === 'string' && worker.scriptURL.includes('sw.js'),
            ),
          );
        },
        undefined,
        { timeout: 10_000, polling: 100 },
      )
      .then(() => true)
      .catch(() => false);
    expect(
      serviceWorkerRegistered,
      'the service worker (sw.js) should still register in the browser build',
    ).toBe(true);

    const canvas = await resolveCanvas(page);
    await expect(canvas).toBeVisible();
    const canvasSize = await canvas.evaluate((element) => ({
      width: element.width,
      height: element.height,
    }));
    const project = await getProject(page);
    expect(canvasSize, 'visible canvas must be sized to the logical project size').toEqual({
      width: project.width,
      height: project.height,
    });
    expect(project.width).toBeGreaterThanOrEqual(16);
    expect(project.width).toBeLessThanOrEqual(1024);
    expect(project.height).toBeGreaterThanOrEqual(16);
    expect(project.height).toBeLessThanOrEqual(1024);
    expect(Array.isArray(project.strokes), 'getProject().strokes must be an array').toBe(true);

    const state = await getState(page);
    expect(state, 'getState() returned no state').toBeTruthy();
    expect(Array.isArray(state.palette), 'getState().palette must be an array').toBe(true);
    expect(state.palette.length, 'getState().palette must expose 18 colours').toBe(18);

    // v0.4.0 native post-export result sheet: it ships in the static DOM but is
    // native-only — on the web it must exist and stay closed.
    const resultDialog = page.locator('#export-result-dialog');
    await expect(resultDialog, '#export-result-dialog should exist in the web build').toHaveCount(1);
    await expect(resultDialog, 'the native export result sheet must be closed on web').toBeHidden();
    expect(
      await page.evaluate(() => document.getElementById('export-result-dialog').open),
      'the native export result dialog must not be open on web',
    ).toBe(false);

    const desktopShot = await screenshot(page, 'desktop');
    test.info().annotations.push({
      type: 'evidence',
      description: `desktop screenshot: ${desktopShot}`,
    });
    consoleCollector.assertClean('during boot');
  });

  test('desktop layout fits 1440x900 with a reachable toolbar', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    await expectNoHorizontalOverflow(page, 'desktop 1440x900');

    const controls = await resolvePrimaryControls(page);
    const names = controls.map(({ name }) => name);
    expect(
      names,
      `Primary controls missing from the desktop toolbar: expected palette, brush, undo, redo, ` +
        `playPause and export; found [${names.join(', ')}]`,
    ).toEqual(
      expect.arrayContaining(['palette swatch', 'brush button', 'undo', 'redo', 'playPause', 'export']),
    );
    for (const { name, locator } of controls) {
      await expect(locator, `${name} should be visible on desktop`).toBeVisible();
    }

    const canvasBox = await (await resolveCanvas(page)).boundingBox();
    expect(canvasBox, 'drawing canvas has no layout box').toBeTruthy();
    expect(canvasBox.width).toBeGreaterThan(100);
    expect(canvasBox.height).toBeGreaterThan(100);

    consoleCollector.assertClean('desktop layout');
  });

  test('palette exposes the exact 18 contract colours with a selected state', async ({ page }) => {
    attachConsoleCollector(page);
    await openApp(page);

    const swatches = await paletteSwatches(page);
    const colors = swatches
      .map(({ color }) => (color || '').toLowerCase())
      .filter((color) => color.length > 0);
    expect(colors.length, `palette swatch count (data-color) — found ${colors.length}`).toBe(18);
    expect(new Set(colors).size, 'palette contains duplicate data-color values').toBe(18);
    for (const expected of PALETTE) {
      expect(colors, `palette is missing contract colour ${expected}`).toContain(expected);
    }

    const state = await getState(page);
    const statePalette = state.palette.map((color) => String(color).toLowerCase());
    expect(
      [...new Set(statePalette)].sort(),
      'getState().palette does not match the contract palette',
    ).toEqual([...PALETTE].sort());

    await selectColor(page, '#ff4d5e');
    expect(await selectedPaletteColors(page), 'exactly one palette swatch should be selected').toEqual([
      '#ff4d5e',
    ]);

    await selectColor(page, '#2ec4b6');
    expect(await selectedPaletteColors(page), 'selection should move to the new colour').toEqual([
      '#2ec4b6',
    ]);
  });

  test('brush picker exposes the 8 contract brushes with a selected state', async ({ page }) => {
    attachConsoleCollector(page);
    await openApp(page);

    const buttons = await brushButtons(page);
    const ids = buttons.map(({ brush }) => brush).filter(Boolean);
    expect(ids.length, `brush button count (data-brush) — found ${ids.length}`).toBe(BRUSH_IDS.length);
    expect(
      [...new Set(ids)].sort(),
      'brush picker does not expose the contract brush ids',
    ).toEqual([...BRUSH_IDS].sort());

    for (const id of BRUSH_IDS) {
      await selectBrush(page, id);
      expect(await selectedBrushIds(page), 'exactly one brush should be selected').toEqual([id]);
    }
  });

  test('no console errors, page errors, or missing same-origin assets', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    // Exercise the most common interactions to flush async errors before asserting.
    await selectColor(page, '#4361ee');
    await selectBrush(page, 'wobble');
    await setSliderValue(page, 'wiggle', 1.5);
    await setSliderValue(page, 'speed', 1.5);
    await togglePlayPause(page); // pause
    await togglePlayPause(page); // resume
    await whenIdle(page);
    await page.waitForTimeout(300);

    consoleCollector.assertClean('after boot + palette/brush/slider/play interactions');
  });
});
