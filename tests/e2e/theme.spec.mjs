/**
 * Theme (light / dark) specs.
 *
 * Covers the dark-mode contract: light default, toggle button + ARIA/icon state,
 * localStorage persistence across reloads, `prefers-color-scheme` default in a fresh
 * profile, the `T` keyboard shortcut, the `window.__jiggle` theme hooks, mobile header
 * fit/44px target, and the regression guarantee that theming never affects artwork
 * pixels or exported GIF bytes.
 *
 * @see docs/CONTRACTS.md — test hooks; task-5 for the dark-mode contract.
 */
import { test, expect } from 'playwright/test';
import { createHash } from 'node:crypto';
import {
  attachConsoleCollector,
  canvasFingerprint,
  captureBlobDownload,
  expectNoHorizontalOverflow,
  getProject,
  openApp,
  parseGif,
  readFileBytes,
  saveDownload,
  screenshot,
  touchDragStroke,
  waitForReady,
  whenIdle,
} from './helpers.mjs';

/** Expected light-theme values (semantic tokens in styles.css `:root`). */
const LIGHT = Object.freeze({
  dataTheme: 'light',
  bodyBackground: 'rgb(247, 239, 223)',
  panelBackground: 'rgb(253, 251, 244)',
  bodyColor: 'rgb(31, 29, 43)',
  metaThemeColor: '#f7efdf',
  buttonLabel: 'Switch to dark mode',
  buttonPressed: 'false',
  sunHidden: true,
  moonHidden: false,
});

/** Expected dark-theme values (`html[data-theme='dark']` overrides). */
const DARK = Object.freeze({
  dataTheme: 'dark',
  bodyBackground: 'rgb(21, 16, 32)',
  panelBackground: 'rgb(34, 27, 49)',
  bodyColor: 'rgb(243, 236, 223)',
  metaThemeColor: '#151020',
  buttonLabel: 'Switch to light mode',
  buttonPressed: 'true',
  sunHidden: false,
  moonHidden: true,
});

/** GIF options chosen so light-vs-dark exports are quick and byte-comparable. */
const REGRESSION_GIF_OPTIONS = Object.freeze({ fps: 10, duration: 1, scale: 1, maxColors: 32 });

/**
 * Read the complete observable theme state.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<object>}
 */
async function readTheme(page) {
  return page.evaluate(() => {
    const styleOf = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const computed = getComputedStyle(element);
      return {
        background: computed.backgroundColor,
        color: computed.color,
        display: computed.display,
      };
    };
    const button = document.getElementById('btn-theme');
    const sun = document.querySelector('#btn-theme .icon-sun');
    const moon = document.querySelector('#btn-theme .icon-moon');
    return {
      dataTheme: document.documentElement.dataset.theme,
      body: styleOf('body'),
      panel: styleOf('.panel'),
      metaThemeColor:
        document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
      buttonLabel: button?.getAttribute('aria-label') ?? null,
      buttonPressed: button?.getAttribute('aria-pressed') ?? null,
      sunHidden: sun ? sun.hidden : null,
      moonHidden: moon ? moon.hidden : null,
      storedTheme: (() => {
        try {
          return localStorage.getItem('jigglepaint.theme');
        } catch {
          return null;
        }
      })(),
      hookTypes: {
        getTheme: typeof window.__jiggle?.getTheme,
        setTheme: typeof window.__jiggle?.setTheme,
        toggleTheme: typeof window.__jiggle?.toggleTheme,
      },
      hookTheme: typeof window.__jiggle?.getTheme === 'function' ? window.__jiggle.getTheme() : null,
    };
  });
}

/**
 * Assert every light-theme observable.
 * @param {object} snapshot result of readTheme()
 */
function expectLightTheme(snapshot) {
  expect(snapshot.dataTheme, 'html[data-theme] should be "light"').toBe(LIGHT.dataTheme);
  expect(snapshot.body.background, 'body background should use the light --page-bg token').toBe(
    LIGHT.bodyBackground,
  );
  expect(snapshot.panel.background, 'panels should use the light --panel token').toBe(
    LIGHT.panelBackground,
  );
  expect(snapshot.body.color, 'body text should use the light --fg token').toBe(LIGHT.bodyColor);
  expect(snapshot.metaThemeColor, 'meta[name=theme-color] should be the light page colour').toBe(
    LIGHT.metaThemeColor,
  );
  expect(snapshot.buttonLabel, '#btn-theme aria-label should invite dark mode in light').toBe(
    LIGHT.buttonLabel,
  );
  expect(snapshot.buttonPressed, '#btn-theme aria-pressed should be false in light').toBe(
    LIGHT.buttonPressed,
  );
  expect(snapshot.sunHidden, 'sun icon should be hidden in light mode').toBe(LIGHT.sunHidden);
  expect(snapshot.moonHidden, 'moon icon should be visible in light mode').toBe(LIGHT.moonHidden);
}

/**
 * Assert every dark-theme observable.
 * @param {object} snapshot result of readTheme()
 */
function expectDarkTheme(snapshot) {
  expect(snapshot.dataTheme, 'html[data-theme] should be "dark"').toBe(DARK.dataTheme);
  expect(snapshot.body.background, 'body background should use the dark --page-bg token').toBe(
    DARK.bodyBackground,
  );
  expect(snapshot.panel.background, 'panels should use the dark --panel token').toBe(
    DARK.panelBackground,
  );
  expect(snapshot.body.color, 'body text should use the dark --fg token').toBe(DARK.bodyColor);
  expect(snapshot.metaThemeColor, 'meta[name=theme-color] should be the dark page colour').toBe(
    DARK.metaThemeColor,
  );
  expect(snapshot.buttonLabel, '#btn-theme aria-label should invite light mode in dark').toBe(
    DARK.buttonLabel,
  );
  expect(snapshot.buttonPressed, '#btn-theme aria-pressed should be true in dark').toBe(
    DARK.buttonPressed,
  );
  expect(snapshot.sunHidden, 'sun icon should be visible in dark mode').toBe(DARK.sunHidden);
  expect(snapshot.moonHidden, 'moon icon should be hidden in dark mode').toBe(DARK.moonHidden);
}

/**
 * Click #btn-theme and wait for the 180ms token colour transition to settle.
 * @param {import('playwright/test').Page} page
 */
async function toggleThemeByClick(page) {
  await page.locator('#btn-theme').click();
  await page.waitForTimeout(320);
}

/**
 * Reload the app, returning the data-theme value set by the inline pre-paint script
 * (i.e. before the app bundle runs).
 * @param {import('playwright/test').Page} page
 * @returns {Promise<string|null>}
 */
async function reloadApp(page) {
  const response = await page.reload({ waitUntil: 'domcontentloaded' });
  expect(response, 'reload returned no response').toBeTruthy();
  expect(response.status(), 'reload should serve 200').toBe(200);
  const earlyTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? null);
  await waitForReady(page);
  await whenIdle(page);
  return earlyTheme;
}

/**
 * Seed deterministic artwork through the contract hook.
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

/**
 * Export a GIF through the contract hook and save it for byte comparison.
 * @param {import('playwright/test').Page} page
 * @param {string} filename
 * @returns {Promise<{ file: string, bytes: Uint8Array, sha256: string }>}
 */
async function exportGifForComparison(page, filename) {
  const download = await captureBlobDownload(page, {
    hook: 'exportGif',
    opts: REGRESSION_GIF_OPTIONS,
    suggestedName: filename,
  });
  const file = await saveDownload(download, filename);
  const bytes = await readFileBytes(file);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { file, bytes, sha256 };
}

test.describe('JigglePaint theme (light/dark)', () => {
  test('defaults to the light theme with semantic light tokens', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    const snapshot = await readTheme(page);
    expectLightTheme(snapshot);
    expect(snapshot.storedTheme, 'a fresh profile must not have a stored theme choice').toBeNull();
    expect(snapshot.hookTypes, 'window.__jiggle should expose the theme hooks').toEqual({
      getTheme: 'function',
      setTheme: 'function',
      toggleTheme: 'function',
    });
    expect(snapshot.hookTheme, '__jiggle.getTheme() should agree with html[data-theme]').toBe(
      'light',
    );
    consoleCollector.assertClean('light theme boot');
  });

  test('theme button toggles light↔dark tokens, ARIA state, icons, meta and localStorage', async ({
    page,
  }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    await toggleThemeByClick(page);
    let snapshot = await readTheme(page);
    expectDarkTheme(snapshot);
    expect(snapshot.storedTheme, 'clicking the toggle should persist the choice').toBe('dark');

    await toggleThemeByClick(page);
    snapshot = await readTheme(page);
    expectLightTheme(snapshot);
    expect(snapshot.storedTheme, 'toggling back should persist the light choice').toBe('light');
    consoleCollector.assertClean('theme toggling');
  });

  test('dark choice persists across reload and is applied before the app boots', async ({ page }) => {
    attachConsoleCollector(page);
    await openApp(page);
    await toggleThemeByClick(page);
    expect((await readTheme(page)).dataTheme).toBe('dark');

    const earlyTheme = await reloadApp(page);
    expect(
      earlyTheme,
      'the inline pre-paint script should set data-theme="dark" before the app bundle runs (no light flash)',
    ).toBe('dark');

    const snapshot = await readTheme(page);
    expectDarkTheme(snapshot);
    expect(snapshot.storedTheme, 'stored choice should survive the reload').toBe('dark');
  });

  test('T toggles the theme, but is ignored in form fields and open dialogs', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    await page.keyboard.press('t');
    await page.waitForTimeout(320);
    expect((await readTheme(page)).dataTheme, 'pressing T should switch to dark').toBe('dark');

    await page.keyboard.press('t');
    await page.waitForTimeout(320);
    expect((await readTheme(page)).dataTheme, 'pressing T again should switch back to light').toBe(
      'light',
    );

    // Ignored while typing in a form field.
    await page.locator('#custom-color').focus();
    await page.keyboard.press('t');
    await page.waitForTimeout(320);
    expect(
      (await readTheme(page)).dataTheme,
      'T must be ignored while a form field has focus',
    ).toBe('light');
    await page.evaluate(() => document.activeElement?.blur?.());

    // Ignored while a dialog is open.
    await page.locator('#btn-export').click();
    await expect(page.locator('#export-dialog')).toBeVisible();
    await page.keyboard.press('t');
    await page.waitForTimeout(320);
    expect(
      (await readTheme(page)).dataTheme,
      'T must be ignored while the export dialog is open',
    ).toBe('light');
    await page.locator('#btn-export-close').click();
    await expect(page.locator('#export-dialog')).not.toBeVisible();

    // Still works once the dialog is closed again.
    await page.keyboard.press('t');
    await page.waitForTimeout(320);
    expect((await readTheme(page)).dataTheme, 'T should work again after closing the dialog').toBe(
      'dark',
    );
    consoleCollector.assertClean('keyboard theme toggling');
  });

  test('__jiggle.getTheme/setTheme/toggleTheme hooks work and stay in sync with the UI', async ({
    page,
  }) => {
    attachConsoleCollector(page);
    await openApp(page);

    const hookResult = await page.evaluate(() => {
      const api = window.__jiggle;
      const out = {
        initial: api.getTheme(),
        setThemeType: typeof api.setTheme,
        toggleThemeType: typeof api.toggleTheme,
      };
      api.setTheme('dark');
      out.afterSetDark = api.getTheme();
      api.setTheme('light');
      out.afterSetLight = api.getTheme();
      api.toggleTheme();
      out.afterToggle = api.getTheme();
      return out;
    });
    expect(hookResult).toEqual({
      initial: 'light',
      setThemeType: 'function',
      toggleThemeType: 'function',
      afterSetDark: 'dark',
      afterSetLight: 'light',
      afterToggle: 'dark',
    });

    // The UI must reflect hook-driven changes too (aria, icons, tokens, storage).
    await page.waitForTimeout(320);
    expectDarkTheme(await readTheme(page));
  });

  test('theme never changes artwork pixels or GIF export bytes', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    await seedArtwork(page);
    await page.evaluate(() => window.__jiggle.setPlaying(false)); // freeze wiggle time
    await whenIdle(page);

    const lightFingerprint = await canvasFingerprint(page);
    expect(lightFingerprint.nonBg, 'seeded artwork should have painted pixels').toBeGreaterThan(100);

    const lightGif = await exportGifForComparison(page, 'theme-gif-light.gif');

    await toggleThemeByClick(page); // dark
    const darkFingerprint = await canvasFingerprint(page);
    expect(
      darkFingerprint.hash,
      'canvas pixels changed when only the UI theme changed — theme leaked into the renderer',
    ).toBe(lightFingerprint.hash);
    expect(darkFingerprint.nonBg, 'painted pixel count changed when only the theme changed').toBe(
      lightFingerprint.nonBg,
    );

    const darkGif = await exportGifForComparison(page, 'theme-gif-dark.gif');
    expect(
      darkGif.sha256,
      `GIF export must be byte-identical in light and dark (light ${lightGif.sha256}, dark ${darkGif.sha256})`,
    ).toBe(lightGif.sha256);
    expect(darkGif.bytes.length, 'GIF byte length should be identical across themes').toBe(
      lightGif.bytes.length,
    );

    const gif = parseGif(lightGif.bytes);
    expect(gif.signature, 'comparison export should still be a valid GIF89a').toBe('GIF89a');
    expect(gif.frames, 'comparison export should keep its 10 frames').toBe(10);
    expect(gif.loop, 'comparison export should loop forever').toBe(0);
    const project = await getProject(page);
    expect(gif.width, 'scale:1 export should match the logical canvas width').toBe(project.width);
    expect(gif.height, 'scale:1 export should match the logical canvas height').toBe(project.height);

    test.info().annotations.push({
      type: 'evidence',
      description:
        `theme regression: canvas hash ${lightFingerprint.hash} unchanged; ` +
        `GIF sha256 ${lightGif.sha256} (${lightGif.bytes.length} B) identical light/dark`,
    });
    console.log(
      `[evidence] theme regression canvasHash=${lightFingerprint.hash} ` +
        `gifSha256=${lightGif.sha256} bytes=${lightGif.bytes.length} files=${lightGif.file},${darkGif.file}`,
    );
    consoleCollector.assertClean('theme regression export');
  });

  test('dark desktop screenshot with artwork (1440x900)', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    await seedArtwork(page);
    await toggleThemeByClick(page);

    const snapshot = await readTheme(page);
    expectDarkTheme(snapshot);
    const shot = await screenshot(page, 'dark-desktop');
    test.info().annotations.push({ type: 'evidence', description: `dark desktop: ${shot}` });
    console.log(`[evidence] dark desktop screenshot=${shot}`);
    consoleCollector.assertClean('dark desktop screenshot');
  });
});

test.describe('system prefers-color-scheme: dark', () => {
  // A fresh profile (no localStorage) with an OS dark preference must boot dark.
  test.use({ colorScheme: 'dark' });

  test('fresh profile follows the system dark preference, and an explicit choice overrides it', async ({
    page,
  }) => {
    attachConsoleCollector(page);
    await openApp(page);

    const initial = await readTheme(page);
    expectDarkTheme(initial);
    expect(initial.storedTheme, 'following the OS must not persist a choice').toBeNull();
    expect(initial.hookTheme).toBe('dark');

    // An explicit user choice wins and is persisted...
    await toggleThemeByClick(page);
    const overridden = await readTheme(page);
    expectLightTheme(overridden);
    expect(overridden.storedTheme).toBe('light');

    // ...including across reloads while the OS still prefers dark.
    const earlyTheme = await reloadApp(page);
    expect(earlyTheme, 'stored light choice must win over the system dark preference').toBe('light');
    expectLightTheme(await readTheme(page));
  });
});

test.describe('mobile dark theme (390x844 touch)', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  });

  test('header fits with the theme button, 44x44 target, dark screenshot with artwork', async ({
    page,
  }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    await expectNoHorizontalOverflow(page, 'mobile 390x844 light theme');
    expect(
      await page.evaluate(() => getComputedStyle(document.querySelector('.brand-name')).display),
      'the brand name should be hidden at <=480px so the extra header button fits',
    ).toBe('none');

    const themeButton = page.locator('#btn-theme');
    await expect(themeButton).toBeVisible();
    let box = await themeButton.boundingBox();
    expect(box, '#btn-theme has no layout box on mobile').toBeTruthy();
    expect(box.width, 'theme button touch target width').toBeGreaterThanOrEqual(44);
    expect(box.height, 'theme button touch target height').toBeGreaterThanOrEqual(44);

    // Real touch drawing for the screenshot artwork.
    await page.evaluate(() => window.__jiggle.setColor('#ff4d5e'));
    await touchDragStroke(page, { points: [[0.2, 0.3], [0.5, 0.42], [0.75, 0.34]] });
    await page.evaluate(() => window.__jiggle.setColor('#2ec4b6'));
    await touchDragStroke(page, { points: [[0.2, 0.55], [0.5, 0.5], [0.75, 0.58]] });

    // Toggle with a real touch tap (not a synthetic click). Wait out Chromium's
    // double-tap detection window: a tap shortly after the drawing touches would be
    // treated as the second tap of a double-tap gesture and never synthesise a click.
    await page.waitForTimeout(450);
    box = await themeButton.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(320);
    expectDarkTheme(await readTheme(page));

    await expectNoHorizontalOverflow(page, 'mobile 390x844 dark theme');
    const darkBox = await themeButton.boundingBox();
    expect(darkBox.width).toBeGreaterThanOrEqual(44);
    expect(darkBox.height).toBeGreaterThanOrEqual(44);

    const project = await getProject(page);
    expect(project.strokes.length, 'touch artwork should be on the canvas for the screenshot').toBeGreaterThanOrEqual(2);

    const shot = await screenshot(page, 'dark-mobile');
    test.info().annotations.push({ type: 'evidence', description: `dark mobile: ${shot}` });
    console.log(
      `[evidence] dark mobile screenshot=${shot} themeBtn=${darkBox.width}x${darkBox.height} ` +
        `scrollWidth=${(await page.evaluate(() => document.documentElement.scrollWidth))}`,
    );
    consoleCollector.assertClean('mobile dark theme');
  });
});
