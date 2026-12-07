/**
 * Shared helpers for the JigglePaint Playwright E2E suite.
 *
 * Everything here is dependency-free apart from Node built-ins and `playwright/test`.
 * Specs should import from this module instead of re-implementing pointer math,
 * selector fallbacks, export validation, or media probing.
 *
 * Selector policy: the app must expose a few stable test hooks (canvas id, palette
 * `data-color`, brush `data-brush`, export controls, accessible names). Each lookup
 * below tries a prioritised list of candidates and throws an error that lists every
 * candidate tried, so a mismatch is reported to the Lead with actionable detail
 * instead of silently skipping a test.
 *
 * @see docs/CONTRACTS.md — data model, palette, brush ids and `window.__jiggle` hooks.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'playwright/test';

const execFileAsync = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Absolute repo root, derived from tests/e2e/. */
export const REPO_ROOT = path.resolve(HERE, '..', '..');
/** Directory where exported GIF/PNG/video files are saved as evidence. */
export const DOWNLOADS_DIR = path.join(HERE, 'downloads');
/** Directory where screenshots are saved as evidence. */
export const SCREENSHOTS_DIR = path.join(HERE, 'screenshots');

/** ffprobe binary; overridable for unusual environments. */
export const FFPROBE_BIN = process.env.FFPROBE_BIN || '/usr/bin/ffprobe';

/** Version expected from window.__jiggle.version (see docs/CONTRACTS.md). */
export const APP_VERSION = '0.3.0';

/** Canonical palette from docs/CONTRACTS.md (`PALETTE` in src/engine/color.js). */
export const PALETTE = Object.freeze([
  '#1f1d2b', '#fdfbf4', '#ff4d5e', '#ff8c42', '#ffd23f', '#b8f24a',
  '#3ddc84', '#2ec4b6', '#4cc9f0', '#4361ee', '#7b5cff', '#b15cff',
  '#ff7ad9', '#ff3fa4', '#a9744f', '#8a8fa3', '#f6c6a8', '#2d4a3e',
]);

/** Canonical brush ids from docs/CONTRACTS.md (`BRUSHES` in src/engine/brushes.js). */
export const BRUSH_IDS = Object.freeze([
  'scribble', 'pencil', 'marker', 'spray', 'bubbles', 'zigzag', 'wobble', 'dashes',
]);

/**
 * Selector candidates for stable app controls, in priority order. Entries are CSS
 * strings or `(page) => Locator` factories (role/name based fallbacks).
 */
export const SELECTORS = Object.freeze({
  canvas: [
    '#paint-canvas',
    '[data-testid="paint-canvas"]',
    '.paint-canvas',
    'main canvas',
    'canvas',
  ],
  undo: [
    'button[data-action="undo"]',
    '[data-testid="undo"]',
    'button[aria-label="Undo"]',
    (page) => page.getByRole('button', { name: /^undo/i }),
  ],
  redo: [
    'button[data-action="redo"]',
    '[data-testid="redo"]',
    'button[aria-label="Redo"]',
    (page) => page.getByRole('button', { name: /^redo/i }),
  ],
  playPause: [
    '#btn-play',
    'button[data-action="play-pause"]',
    'button[data-action="toggle-play"]',
    '[data-testid="play-pause"]',
    'button[aria-label*="play" i]',
    'button[aria-label*="pause" i]',
    (page) => page.getByRole('button', { name: /play|pause/i }),
  ],
  clear: [
    'button[data-action="clear"]',
    '[data-testid="clear"]',
    'button[aria-label*="clear" i]',
    (page) => page.getByRole('button', { name: /^clear/i }),
  ],
  exportMenu: [
    '#btn-export',
    'button[data-action="export"]',
    '[data-testid="export-menu"]',
    'button[aria-haspopup="menu"]',
    'button[aria-haspopup="dialog"]',
    (page) => page.getByRole('button', { name: /^export$/i }),
  ],
});

/** Per-export-kind selectors (direct buttons, menu items, test ids). */
const EXPORT_ITEM_SELECTORS = Object.freeze({
  gif: [
    '[data-export="gif"]',
    '[data-export-kind="gif"]',
    '[data-testid="export-gif"]',
  ],
  video: [
    '[data-export="video"]',
    '[data-export-kind="video"]',
    '[data-testid="export-video"]',
  ],
  png: [
    '[data-export="png"]',
    '[data-export-kind="png"]',
    '[data-testid="export-png"]',
  ],
});

/** Accessible-name patterns for export controls. */
const EXPORT_BUTTON_NAMES = Object.freeze({
  gif: /export\s+(gif|animated)/i,
  video: /export\s+(video|webm|mp4)/i,
  png: /export\s+(png|image|still)/i,
});

const EXPECTED_DOWNLOAD_EXTENSIONS = Object.freeze({
  gif: ['gif'],
  video: ['webm', 'mp4'],
  png: ['png'],
  project: ['json'],
});

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

function toLocator(page, candidate) {
  return typeof candidate === 'function' ? candidate(page) : page.locator(candidate);
}

function describeCandidates(candidates) {
  return candidates
    .map((candidate) => (typeof candidate === 'string' ? candidate : '<role/label lookup>'))
    .join('\n  - ');
}

/**
 * Return the first visible locator among `candidates`, or null.
 * @param {import('playwright/test').Page} page
 * @param {Array<string|((page: import('playwright/test').Page) => import('playwright/test').Locator>)} candidates
 * @returns {Promise<import('playwright/test').Locator|null>}
 */
export async function findVisible(page, candidates) {
  for (const candidate of candidates) {
    const locator = toLocator(page, candidate);
    const count = await locator.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const item = locator.nth(i);
      if (await item.isVisible().catch(() => false)) return item;
    }
  }
  return null;
}

/**
 * Like findVisible but throws an actionable error listing every candidate tried.
 * @param {import('playwright/test').Page} page
 * @param {Array<string|Function>} candidates
 * @param {string} description human-readable control description
 * @returns {Promise<import('playwright/test').Locator>}
 */
export async function requireVisible(page, candidates, description) {
  const locator = await findVisible(page, candidates);
  if (locator) return locator;
  throw new Error(
    `Could not find a visible ${description}.\n` +
      `Selectors tried:\n  - ${describeCandidates(candidates)}\n` +
      'The app is missing a stable test hook for this control; ask the Lead to add one ' +
      'or update SELECTORS in tests/e2e/helpers.mjs.',
  );
}

/**
 * Poll for the first visible candidate (used for menus that render after a click).
 * @param {import('playwright/test').Page} page
 * @param {Array<string|Function>} candidates
 * @param {{ timeout?: number, description?: string }} [opts]
 * @returns {Promise<import('playwright/test').Locator>}
 */
export async function waitForVisibleLocator(page, candidates, opts = {}) {
  const timeout = opts.timeout ?? 5_000;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const locator = await findVisible(page, candidates);
    if (locator) return locator;
    await page.waitForTimeout(50);
  }
  return requireVisible(page, candidates, opts.description ?? 'element');
}

/**
 * Poll until the app's `window.__jiggle.ready` flag is true.
 * @param {import('playwright/test').Page} page
 * @param {number} [timeout=20000]
 */
export async function waitForReady(page, timeout = 20_000) {
  try {
    await page.waitForFunction(
      () => Boolean(window.__jiggle && window.__jiggle.ready === true),
      undefined,
      { timeout, polling: 100 },
    );
  } catch {
    const bodyText = await page
      .locator('body')
      .innerText()
      .catch(() => '<body text unavailable>');
    throw new Error(
      `window.__jiggle.ready never became true within ${timeout}ms.\n` +
        `Visible page text: ${JSON.stringify(bodyText.slice(0, 400))}\n` +
        'The app may still be the "JigglePaint is booting…" placeholder or app.js threw during init.',
    );
  }
}

/**
 * Navigate to the app and wait until it is fully initialised.
 * @param {import('playwright/test').Page} page
 * @param {{ timeout?: number }} [opts]
 */
export async function openApp(page, opts = {}) {
  const response = await page.goto('/', {
    waitUntil: 'domcontentloaded',
    timeout: opts.timeout ?? 20_000,
  });
  expect(response, 'GET / returned no HTTP response').toBeTruthy();
  expect(response.status(), `GET / should be 200 but was ${response.status()}`).toBe(200);
  await waitForReady(page, opts.timeout ?? 20_000);
  await whenIdle(page);
  return page;
}

/**
 * Resolve after the app has rendered its next animation frame (contract hook).
 * @param {import('playwright/test').Page} page
 */
export async function whenIdle(page) {
  await page.evaluate(async () => {
    if (window.__jiggle && typeof window.__jiggle.whenIdle === 'function') {
      await window.__jiggle.whenIdle();
    }
  });
}

/**
 * @param {import('playwright/test').Page} page
 * @returns {Promise<object>} `window.__jiggle.getState()`
 */
export async function getState(page) {
  return page.evaluate(() => window.__jiggle.getState());
}

/**
 * @param {import('playwright/test').Page} page
 * @returns {Promise<object>} deep clone of the project data model
 */
export async function getProject(page) {
  return page.evaluate(() => window.__jiggle.getProject());
}

// ---------------------------------------------------------------------------
// Console / page-error / network collector
// ---------------------------------------------------------------------------

/**
 * Console errors that are benign in the headless dev environment. Every entry here
 * must be justified; do not add app errors. Chromium requests /favicon.ico
 * automatically and the zero-dependency dev server (correctly) answers 404.
 */
const BENIGN_CONSOLE_ERROR_PATTERNS = Object.freeze([
  /favicon\.ico/i,
]);

/**
 * Attach console/pageerror/HTTP-error collectors to a page.
 * @param {import('playwright/test').Page} page
 * @returns {{ consoleErrors: string[], pageErrors: string[], httpErrors: string[],
 *   assertClean(context?: string): void, detach(): void }}
 */
export function attachConsoleCollector(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  const origin = new URL(page.url() || 'http://127.0.0.1:4180').origin;

  const onConsole = (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (BENIGN_CONSOLE_ERROR_PATTERNS.some((pattern) => pattern.test(text))) return;
    consoleErrors.push(text);
  };
  const onPageError = (error) => {
    pageErrors.push(error && error.message ? error.message : String(error));
  };
  const onResponse = (response) => {
    if (response.status() < 400) return;
    let url;
    try {
      url = new URL(response.url());
    } catch {
      return;
    }
    if (url.origin !== origin) return;
    if (BENIGN_CONSOLE_ERROR_PATTERNS.some((pattern) => pattern.test(url.pathname))) return;
    httpErrors.push(`${response.status()} ${url.pathname}`);
  };

  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('response', onResponse);

  return {
    consoleErrors,
    pageErrors,
    httpErrors,
    /**
     * @param {string} [context] label included in the failure message
     */
    assertClean(context = 'page') {
      expect(
        pageErrors,
        `Uncaught page errors (${context}): ${pageErrors.join(' | ')}`,
      ).toEqual([]);
      expect(
        consoleErrors,
        `Console errors (${context}): ${consoleErrors.join(' | ')}`,
      ).toEqual([]);
      expect(
        httpErrors,
        `Same-origin HTTP errors / missing assets (${context}): ${httpErrors.join(' | ')}`,
      ).toEqual([]);
    },
    detach() {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);
    },
  };
}

// ---------------------------------------------------------------------------
// Screenshots / attachments
// ---------------------------------------------------------------------------

/**
 * Save a screenshot into tests/e2e/screenshots/.
 * @param {import('playwright/test').Page} page
 * @param {string} name file stem, e.g. 'desktop'
 * @param {{ fullPage?: boolean }} [options]
 * @returns {Promise<string>} absolute screenshot path
 */
export async function screenshot(page, name, options = {}) {
  await ensureDir(SCREENSHOTS_DIR);
  const file = path.join(SCREENSHOTS_DIR, name.endsWith('.png') ? name : `${name}.png`);
  await page.screenshot({ path: file, fullPage: options.fullPage ?? false });
  return file;
}

/**
 * Attach a JSON blob to the Playwright report.
 * @param {import('playwright/test').TestInfo} testInfo
 * @param {string} name
 * @param {unknown} data
 */
export async function attachJSON(testInfo, name, data) {
  await testInfo.attach(name, {
    body: JSON.stringify(data, null, 2),
    contentType: 'application/json',
  });
}

/**
 * Attach an existing file to the Playwright report.
 * @param {import('playwright/test').TestInfo} testInfo
 * @param {string} name
 * @param {string} file
 * @param {string} contentType
 */
export async function attachFile(testInfo, name, file, contentType) {
  await testInfo.attach(name, { path: file, contentType });
}

// ---------------------------------------------------------------------------
// Canvas: resolution, pointer/touch drawing, pixel fingerprints
// ---------------------------------------------------------------------------

/**
 * Resolve the visible drawing canvas.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<import('playwright/test').Locator>}
 */
export async function resolveCanvas(page) {
  return requireVisible(page, SELECTORS.canvas, 'drawing canvas (#paint-canvas)');
}

/**
 * @param {import('playwright/test').Page} page
 * @returns {Promise<{ canvas: import('playwright/test').Locator, box: {x:number,y:number,width:number,height:number} }>}
 */
export async function canvasBox(page) {
  const canvas = await resolveCanvas(page);
  const box = await canvas.boundingBox();
  if (!box || box.width < 20 || box.height < 20) {
    throw new Error(`Drawing canvas is not usable: boundingBox=${JSON.stringify(box)}`);
  }
  return { canvas, box };
}

/**
 * Map a normalised canvas point (0..1) to viewport CSS pixels.
 * @param {{x:number,y:number,width:number,height:number}} box
 * @param {number} nx
 * @param {number} ny
 * @returns {{x:number,y:number}}
 */
export function screenPoint(box, nx, ny) {
  return { x: box.x + nx * box.width, y: box.y + ny * box.height };
}

/**
 * Interpolate a normalised path so pointer moves produce a realistic sampled path.
 * @param {Array<[number, number]>} points
 * @param {number} perSegment
 * @returns {Array<[number, number]>}
 */
function interpolatePath(points, perSegment) {
  const result = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    for (let step = 1; step <= perSegment; step += 1) {
      const t = step / perSegment;
      result.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
    }
  }
  return result;
}

/**
 * Draw a stroke with real mouse pointer events (mouse.move/down/move/up).
 * @param {import('playwright/test').Page} page
 * @param {{ points: Array<[number, number]>, perSegment?: number }} opts
 */
export async function drawStroke(page, { points, perSegment = 8 }) {
  const { box } = await canvasBox(page);
  const path = interpolatePath(points, perSegment).map(([nx, ny]) => screenPoint(box, nx, ny));
  const [first, ...rest] = path;
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const point of rest) {
    await page.mouse.move(point.x, point.y);
  }
  await page.mouse.up();
  await whenIdle(page);
}

/**
 * Draw a stroke with real CDP touch events (Android/Chromium touch input path).
 * @param {import('playwright/test').Page} page
 * @param {{ points: Array<[number, number]>, perSegment?: number }} opts
 */
export async function touchDragStroke(page, { points, perSegment = 8 }) {
  const { box } = await canvasBox(page);
  const path = interpolatePath(points, perSegment).map(([nx, ny]) => screenPoint(box, nx, ny));
  const client = await page.context().newCDPSession(page);
  const touchPoint = (point) => ({
    x: point.x,
    y: point.y,
    id: 1,
    radiusX: 5,
    radiusY: 5,
    force: 1,
  });
  try {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [touchPoint(path[0])],
    });
    for (const point of path.slice(1)) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [touchPoint(point)],
      });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await client.detach().catch(() => {});
  }
  await whenIdle(page);
}

/**
 * Read a compact fingerprint of the visible canvas: FNV-1a hash, painted pixel count,
 * distinct RGB colours present (up to 256) and logical pixel dimensions. Computed in
 * the page so no huge pixel arrays cross the Playwright protocol.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<{ width:number, height:number, hash:number, nonBg:number,
 *   uniqueColors:number, colors:string[] } | null>}
 */
export async function canvasFingerprint(page) {
  const canvasSelectors = SELECTORS.canvas.filter((selector) => typeof selector === 'string');
  const fingerprint = await page.evaluate((selectors) => {
    let canvas = null;
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (
          element instanceof HTMLCanvasElement &&
          element.offsetWidth > 0 &&
          element.offsetHeight > 0
        ) {
          canvas = element;
          break;
        }
      }
      if (canvas) break;
    }
    if (!canvas) return null;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    const project = window.__jiggle && window.__jiggle.getProject ? window.__jiggle.getProject() : null;
    let bg = null;
    if (project && typeof project.bg === 'string' && /^#[0-9a-f]{6}$/i.test(project.bg)) {
      const value = Number.parseInt(project.bg.slice(1), 16);
      bg = [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
    }
    let hash = 0x811c9dc5;
    let nonBg = 0;
    const colors = new Set();
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      hash = Math.imul(hash ^ r, 0x01000193);
      hash = Math.imul(hash ^ g, 0x01000193);
      hash = Math.imul(hash ^ b, 0x01000193);
      hash = Math.imul(hash ^ a, 0x01000193);
      if (a > 0) {
        colors.add(((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
        if (bg && (r !== bg[0] || g !== bg[1] || b !== bg[2])) nonBg += 1;
      }
    }
    const palette = [...colors].slice(0, 256).map((packed) => {
      const rgb = (packed >>> 8) & 0xffffff;
      return `#${rgb.toString(16).padStart(6, '0')}`;
    });
    return {
      width,
      height,
      hash: hash >>> 0,
      nonBg,
      uniqueColors: colors.size,
      colors: palette,
    };
  }, canvasSelectors);
  if (!fingerprint) {
    throw new Error(
      'Could not read 2D pixels from the drawing canvas. Is it a <canvas> rendered with a 2D context?',
    );
  }
  return fingerprint;
}

/**
 * Wait up to `timeout` ms for the canvas pixels to change (wiggle animation).
 * @param {import('playwright/test').Page} page
 * @param {{ timeout?: number, interval?: number }} [opts]
 * @returns {Promise<{ changed: boolean, first: object, last: object }>}
 */
export async function waitForCanvasChange(page, opts = {}) {
  const timeout = opts.timeout ?? 4_000;
  const interval = opts.interval ?? 120;
  const first = await canvasFingerprint(page);
  const deadline = Date.now() + timeout;
  let last = first;
  while (Date.now() < deadline) {
    await page.waitForTimeout(interval);
    last = await canvasFingerprint(page);
    if (last.hash !== first.hash) return { changed: true, first, last };
  }
  return { changed: false, first, last };
}

/**
 * True when the element signals a "selected/pressed" state via ARIA, a data
 * attribute, or a class name. Used for palette/brush selection assertions.
 * @param {import('playwright/test').Locator} locator
 * @returns {Promise<boolean>}
 */
export async function isToggled(locator) {
  return locator.evaluate((element) => {
    for (const attribute of ['aria-pressed', 'aria-selected', 'aria-checked']) {
      const value = element.getAttribute(attribute);
      if (value === 'true') return true;
      if (value === 'false') return false;
    }
    if (element.dataset.selected === 'true' || element.dataset.active === 'true') return true;
    const classes = element.classList ? [...element.classList] : [];
    return classes.some((className) =>
      /selected|active|current|pressed/i.test(className),
    );
  });
}

// ---------------------------------------------------------------------------
// Palette / brush / action controls
// ---------------------------------------------------------------------------

/**
 * Visible palette swatches discovered via `[data-color]`.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<Array<{ color: string|null, locator: import('playwright/test').Locator }>>}
 */
export async function paletteSwatches(page) {
  // Prefer the palette's own container: the canvas-background swatches may also use
  // data-color. (#palette is the app's palette group; the fallback keeps the helper
  // usable for apps that use a single flat [data-color] set.)
  let locator = page.locator('#palette [data-color], [data-palette] [data-color]');
  if ((await locator.count()) === 0) locator = page.locator('[data-color]');
  const count = await locator.count();
  const swatches = [];
  for (let i = 0; i < count; i += 1) {
    const item = locator.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    const color = await item.getAttribute('data-color');
    swatches.push({ color, locator: item });
  }
  return swatches;
}

/**
 * Resolve a palette swatch by exact contract hex (case-insensitive).
 * @param {import('playwright/test').Page} page
 * @param {string} hex
 * @returns {Promise<import('playwright/test').Locator>}
 */
export async function paletteSwatch(page, hex) {
  const swatches = await paletteSwatches(page);
  const match = swatches.find(
    ({ color }) => typeof color === 'string' && color.toLowerCase() === hex.toLowerCase(),
  );
  if (match) return match.locator;
  throw new Error(
    `No visible palette swatch with data-color="${hex}". ` +
      `Found: ${swatches.map(({ color }) => color).join(', ') || '<none>'}`,
  );
}

/**
 * Click a palette swatch and assert the app selected it (ARIA/class state).
 * @param {import('playwright/test').Page} page
 * @param {string} hex
 */
export async function selectColor(page, hex) {
  const swatch = await paletteSwatch(page, hex);
  await swatch.click();
  await whenIdle(page);
  expect(
    await isToggled(swatch),
    `Palette swatch ${hex} does not expose a selected state. Expected aria-pressed="true" ` +
      '(preferred), aria-selected, data-selected="true", or a selected/active class.',
  ).toBe(true);
  const state = await getState(page);
  if (typeof state.color === 'string') {
    expect(state.color.toLowerCase(), 'state.color did not follow palette click').toBe(
      hex.toLowerCase(),
    );
  }
}

/**
 * Colours of currently pressed/selected palette swatches.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
export async function selectedPaletteColors(page) {
  const swatches = await paletteSwatches(page);
  const selected = [];
  for (const { color, locator } of swatches) {
    if (color && (await isToggled(locator))) selected.push(color.toLowerCase());
  }
  return selected;
}

/**
 * Visible brush controls discovered via `[data-brush]`.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<Array<{ brush: string|null, locator: import('playwright/test').Locator }>>}
 */
export async function brushButtons(page) {
  const locator = page.locator('[data-brush]');
  const count = await locator.count();
  const buttons = [];
  for (let i = 0; i < count; i += 1) {
    const item = locator.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    const brush = await item.getAttribute('data-brush');
    buttons.push({ brush, locator: item });
  }
  return buttons;
}

/**
 * Resolve a brush control by contract id.
 * @param {import('playwright/test').Page} page
 * @param {string} id
 * @returns {Promise<import('playwright/test').Locator>}
 */
export async function brushButton(page, id) {
  const buttons = await brushButtons(page);
  const match = buttons.find(({ brush }) => brush === id);
  if (match) return match.locator;
  throw new Error(
    `No visible brush control with data-brush="${id}". ` +
      `Found: ${buttons.map(({ brush }) => brush).join(', ') || '<none>'}`,
  );
}

/**
 * Click a brush button and assert app state follows.
 * @param {import('playwright/test').Page} page
 * @param {string} id
 */
export async function selectBrush(page, id) {
  const button = await brushButton(page, id);
  await button.click();
  await whenIdle(page);
  expect(
    await isToggled(button),
    `Brush button "${id}" does not expose a selected state (expected aria-pressed="true").`,
  ).toBe(true);
  const state = await getState(page);
  expect(state.brushId, `state.brushId did not follow brush click for "${id}"`).toBe(id);
}

/**
 * Brush ids of currently pressed/selected brush controls.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
export async function selectedBrushIds(page) {
  const buttons = await brushButtons(page);
  const selected = [];
  for (const { brush, locator } of buttons) {
    if (brush && (await isToggled(locator))) selected.push(brush);
  }
  return selected;
}

/**
 * Click the Undo button.
 * @param {import('playwright/test').Page} page
 */
export async function clickUndo(page) {
  const button = await requireVisible(page, SELECTORS.undo, 'undo button');
  await button.click();
  await whenIdle(page);
}

/**
 * Click the Redo button.
 * @param {import('playwright/test').Page} page
 */
export async function clickRedo(page) {
  const button = await requireVisible(page, SELECTORS.redo, 'redo button');
  await button.click();
  await whenIdle(page);
}

/**
 * Click play/pause and wait until `state.playing` flips.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<object>} new state
 */
export async function togglePlayPause(page) {
  const button = await requireVisible(page, SELECTORS.playPause, 'play/pause button');
  const before = await getState(page);
  await button.click();
  try {
    await page.waitForFunction(
      (previous) => window.__jiggle.getState().playing !== previous,
      before.playing,
      { timeout: 3_000, polling: 50 },
    );
  } catch {
    throw new Error(
      `Play/pause button did not change state.playing (still ${JSON.stringify(before.playing)}).`,
    );
  }
  return getState(page);
}

// ---------------------------------------------------------------------------
// Sliders
// ---------------------------------------------------------------------------

/**
 * Resolve a range slider by setting name: 'wiggle', 'speed' or 'size'.
 * @param {import('playwright/test').Page} page
 * @param {string} kind
 * @returns {Promise<import('playwright/test').Locator>}
 */
export async function resolveSlider(page, kind) {
  const idAliases = kind === 'size' ? ['brush-size', 'size'] : [kind];
  const candidates = [
    `input[type="range"][data-setting="${kind}"]`,
    `input[type="range"][data-slider="${kind}"]`,
    `input[type="range"][name="${kind}"]`,
    `input[type="range"][aria-label*="${kind}" i]`,
    ...idAliases.map((id) => `input[type="range"]#${id}`),
    `input[type="range"]#${kind}-slider`,
  ];
  const direct = await findVisible(page, candidates);
  if (direct) return direct;
  const roleLocator = page.getByRole('slider', { name: new RegExp(kind, 'i') }).first();
  if (await roleLocator.isVisible().catch(() => false)) return roleLocator;
  throw new Error(
    `Could not find a visible ${kind} slider.\n` +
      `Selectors tried:\n  - ${candidates.join('\n  - ')}\n  - role=slider[name~=/${kind}/i]`,
  );
}

/**
 * Set a range slider value (real input+change DOM events) and wait for the app idle.
 * @param {import('playwright/test').Page} page
 * @param {string} kind
 * @param {number} value
 */
export async function setSliderValue(page, kind, value) {
  const slider = await resolveSlider(page, kind);
  await slider.evaluate((element, nextValue) => {
    element.value = String(nextValue);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await whenIdle(page);
}

// ---------------------------------------------------------------------------
// Export triggering (UI + hooks) and downloads
// ---------------------------------------------------------------------------

/**
 * Trigger an export from the real UI. Supports three shapes:
 *  1. one direct button per format (data-export / accessible name),
 *  2. an export menu (click menu, then item), and
 *  3. the JigglePaint export dialog (#btn-export -> format tab -> #btn-export-run).
 * @param {import('playwright/test').Page} page
 * @param {'gif'|'video'|'png'} kind
 * @returns {Promise<'direct'|'menu'|'dialog'>}
 */
export async function triggerExportUI(page, kind) {
  const namePattern = EXPORT_BUTTON_NAMES[kind];

  // 1) Direct per-format export control.
  const direct = await findVisible(page, [
    ...EXPORT_ITEM_SELECTORS[kind],
    (targetPage) => targetPage.getByRole('button', { name: namePattern }),
  ]);
  if (direct) {
    await direct.click();
    return 'direct';
  }

  // 2) Open the export surface (button, menu, or modal dialog).
  const openButton = await requireVisible(
    page,
    SELECTORS.exportMenu,
    'export button (#btn-export or accessible name "Export")',
  );
  await openButton.click();

  // 3) Choose the format tab/option if the dialog exposes one. The dialog may be
  //    rendered asynchronously, so poll briefly.
  let tab = null;
  const tabCandidates = [
    `[data-format="${kind}"]`,
    `[data-export-format="${kind}"]`,
    `#tab-${kind}`,
  ];
  const tabDeadline = Date.now() + 3_000;
  while (!tab && Date.now() < tabDeadline) {
    tab = await findVisible(page, tabCandidates);
    if (tab) break;
    await page.waitForTimeout(50);
  }
  if (!tab) {
    const roleTab = page.getByRole('tab', { name: new RegExp(`^${kind}$`, 'i') }).first();
    if (await roleTab.isVisible().catch(() => false)) tab = roleTab;
  }
  if (tab) {
    await tab.click();
    // Wait until the run button label reflects the requested format.
    await page
      .getByRole('button', { name: namePattern })
      .first()
      .waitFor({ state: 'visible', timeout: 5_000 })
      .catch(() => {});
  }

  // 4) Run the export.
  const runButton = await waitForVisibleLocator(
    page,
    [
      '#btn-export-run',
      '[data-action="export-run"]',
      '[data-testid="export-run"]',
      (targetPage) => targetPage.getByRole('button', { name: namePattern }),
      (targetPage) => targetPage.getByRole('button', { name: /^(export|start export|render)($|\s)/i }),
    ],
    { timeout: 5_000, description: `${kind} export run button` },
  );
  await runButton.click();
  return tab ? 'dialog' : 'menu';
}

/**
 * Capture a download produced by a real UI export action.
 * @param {import('playwright/test').Page} page
 * @param {'gif'|'video'|'png'} kind
 * @param {{ timeout?: number }} [opts]
 * @returns {Promise<{ download: import('playwright/test').Download, via: string }>}
 */
export async function captureUIExport(page, kind, opts = {}) {
  const timeout = opts.timeout ?? 150_000;
  const downloadPromise = page.waitForEvent('download', { timeout });
  const via = await triggerExportUI(page, kind);
  const download = await downloadPromise;
  const failure = await download.failure();
  if (failure) {
    throw new Error(`UI ${kind} export download failed (triggered via ${via}): ${failure}`);
  }
  return { download, via };
}

/**
 * Save a download into tests/e2e/downloads/.
 * @param {import('playwright/test').Download} download
 * @param {string} filename
 * @returns {Promise<string>} absolute path
 */
export async function saveDownload(download, filename) {
  await ensureDir(DOWNLOADS_DIR);
  const file = path.join(DOWNLOADS_DIR, filename);
  await download.saveAs(file);
  const stats = await fs.stat(file);
  expect(stats.size, `Downloaded file ${filename} is empty`).toBeGreaterThan(0);
  return file;
}

/**
 * Assert the exported download filename follows the contract
 * `jigglepaint-<kind>-YYYYMMDD-HHMMSS.<ext>` (see src/export/filename.js).
 * @param {import('playwright/test').Download} download
 * @param {'gif'|'video'|'png'|'project'} kind
 * @returns {string} suggested filename
 */
export function expectExportFilename(download, kind) {
  const extensions = EXPECTED_DOWNLOAD_EXTENSIONS[kind];
  const pattern = new RegExp(
    `^jigglepaint-${kind}-\\d{8}-\\d{6}\\.(${extensions.join('|')})$`,
    'i',
  );
  const name = download.suggestedFilename();
  expect(name, `Export filename ${JSON.stringify(name)} does not match ${pattern}`).toMatch(
    pattern,
  );
  return name;
}

/**
 * Run a `window.__jiggle.export*` hook that resolves to a Blob, download it through
 * the browser (blob URL + `<a download>`), and capture the Playwright download event.
 * @param {import('playwright/test').Page} page
 * @param {{ hook: 'exportGif'|'exportPng', opts?: object, suggestedName: string,
 *   timeout?: number }} opts
 * @returns {Promise<import('playwright/test').Download>}
 */
export async function captureBlobDownload(page, opts) {
  const timeout = opts.timeout ?? 150_000;
  const downloadPromise = page.waitForEvent('download', { timeout });
  await page.evaluate(
    async ({ hook, hookOpts, suggestedName }) => {
      const api = window.__jiggle;
      if (!api || typeof api[hook] !== 'function') {
        throw new Error(`window.__jiggle.${hook} is not a function`);
      }
      const result = await api[hook](hookOpts);
      if (!(result instanceof Blob)) {
        throw new Error(`window.__jiggle.${hook}() did not resolve to a Blob`);
      }
      const url = URL.createObjectURL(result);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = suggestedName;
      anchor.style.display = 'none';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    },
    { hook: opts.hook, hookOpts: opts.opts ?? {}, suggestedName: opts.suggestedName },
  );
  const download = await downloadPromise;
  const failure = await download.failure();
  if (failure) throw new Error(`Hook ${opts.hook} download failed: ${failure}`);
  return download;
}

/**
 * Run `window.__jiggle.exportVideo()`, download the resulting Blob, and return the
 * download plus the mime/extension/size metadata resolved by the exporter.
 * @param {import('playwright/test').Page} page
 * @param {{ opts?: object, timeout?: number }} [options]
 * @returns {Promise<{ download: import('playwright/test').Download,
 *   meta: { mimeType: string, extension: string, size: number, type: string } }>}
 */
export async function captureHookVideoExport(page, options = {}) {
  const timeout = options.timeout ?? 180_000;
  const downloadPromise = page.waitForEvent('download', { timeout });
  const meta = await page.evaluate(async (opts) => {
    const api = window.__jiggle;
    if (!api || typeof api.exportVideo !== 'function') {
      throw new Error('window.__jiggle.exportVideo is not a function');
    }
    const result = await api.exportVideo(opts);
    if (!result || !(result.blob instanceof Blob)) {
      throw new Error('window.__jiggle.exportVideo() did not resolve to {blob, mimeType, extension}');
    }
    const { blob, mimeType, extension } = result;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `jigglepaint-video-hook.${extension}`;
    anchor.style.display = 'none';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return { mimeType, extension, size: blob.size, type: blob.type };
  }, options.opts ?? {});
  const download = await downloadPromise;
  const failure = await download.failure();
  if (failure) throw new Error(`Hook exportVideo download failed: ${failure}`);
  return { download, meta };
}

// ---------------------------------------------------------------------------
// File parsing: GIF / PNG / video magic, ffprobe
// ---------------------------------------------------------------------------

/**
 * @param {string} file
 * @returns {Promise<Uint8Array>}
 */
export async function readFileBytes(file) {
  const buffer = await fs.readFile(file);
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function asciiFromBytes(bytes, offset, length) {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

/**
 * Parse the structural bits of a GIF we care about without external dependencies:
 * version signature, logical screen size, image count, NETSCAPE loop count and
 * per-frame delays (centiseconds).
 * @param {Uint8Array} bytes
 * @returns {{ signature: string, width: number, height: number, frames: number,
 *   loop: number|null, delays: number[] }}
 */
export function parseGif(bytes) {
  if (bytes.length < 13) throw new Error(`GIF too short: ${bytes.length} bytes`);
  const signature = asciiFromBytes(bytes, 0, 6);
  if (signature !== 'GIF89a' && signature !== 'GIF87a') {
    throw new Error(`Not a GIF: signature ${JSON.stringify(signature)}`);
  }
  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  const packed = bytes[10];
  let pos = 13;
  if (packed & 0x80) pos += 3 * (2 << (packed & 0x07));

  let frames = 0;
  let loop = null;
  const delays = [];
  const skipSubBlocks = () => {
    while (pos < bytes.length) {
      const size = bytes[pos];
      pos += 1;
      if (size === 0) return;
      pos += size;
    }
    throw new Error('GIF ended inside a data sub-block chain');
  };

  while (pos < bytes.length) {
    const block = bytes[pos];
    if (block === 0x3b) {
      return { signature, width, height, frames, loop, delays };
    }
    if (block === 0x21) {
      const label = bytes[pos + 1];
      pos += 2;
      const subBlocks = [];
      while (pos < bytes.length) {
        const size = bytes[pos];
        pos += 1;
        if (size === 0) break;
        subBlocks.push(bytes.slice(pos, pos + size));
        pos += size;
      }
      if (label === 0xf9 && subBlocks[0] && subBlocks[0].length >= 4) {
        delays.push(subBlocks[0][1] | (subBlocks[0][2] << 8));
      }
      if (label === 0xff && subBlocks[0]) {
        const appId = asciiFromBytes(subBlocks[0], 0, 11);
        if (appId === 'NETSCAPE2.0' && subBlocks[1] && subBlocks[1][0] === 1) {
          loop = subBlocks[1][1] | (subBlocks[1][2] << 8);
        }
      }
      continue;
    }
    if (block === 0x2c) {
      frames += 1;
      const flags = bytes[pos + 9];
      pos += 10;
      if (flags & 0x80) pos += 3 * (2 << (flags & 0x07));
      pos += 1; // LZW minimum code size
      skipSubBlocks();
      continue;
    }
    throw new Error(`Unexpected GIF block byte 0x${block.toString(16)} at offset ${pos}`);
  }
  throw new Error('GIF has no trailer (0x3B) — file is truncated');
}

/**
 * Parse PNG magic + IHDR dimensions.
 * @param {Uint8Array} bytes
 * @returns {{ width: number, height: number, bitDepth: number, colorType: number }}
 */
export function parsePng(bytes) {
  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33) throw new Error(`PNG too short: ${bytes.length} bytes`);
  for (let i = 0; i < magic.length; i += 1) {
    if (bytes[i] !== magic[i]) {
      throw new Error(`Not a PNG: byte ${i} is 0x${bytes[i].toString(16)}, expected 0x${magic[i].toString(16)}`);
    }
  }
  if (asciiFromBytes(bytes, 12, 4) !== 'IHDR') {
    throw new Error('PNG is missing the IHDR chunk');
  }
  const readUint32 = (offset) =>
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  return {
    width: readUint32(16),
    height: readUint32(20),
    bitDepth: bytes[24],
    colorType: bytes[25],
  };
}

/**
 * Detect the container of a recorded video by magic bytes.
 * @param {Uint8Array} bytes
 * @returns {'webm'|'mp4'}
 */
export function detectVideoFormat(bytes) {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'webm';
  }
  if (bytes.length >= 12 && asciiFromBytes(bytes, 4, 4) === 'ftyp') return 'mp4';
  throw new Error(
    `Unknown video container: first bytes ${[...bytes.slice(0, 12)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join(' ')}`,
  );
}

/**
 * @returns {Promise<boolean>} whether ffprobe is on PATH
 */
export async function hasFfprobe() {
  try {
    await execFileAsync(FFPROBE_BIN, ['-version'], { timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Run ffprobe and return the parsed JSON (`-show_format -show_streams`).
 * @param {string} file
 * @returns {Promise<object>}
 */
export async function ffprobe(file) {
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      { maxBuffer: 20 * 1024 * 1024, timeout: 30_000 },
    );
    return JSON.parse(stdout);
  } catch (error) {
    const detail = error && error.stderr ? String(error.stderr).trim() : String(error);
    throw new Error(`ffprobe failed for ${file}: ${detail}`);
  }
}

/**
 * @param {object} probe ffprobe JSON
 * @returns {object|null} first video stream
 */
export function findVideoStream(probe) {
  return (probe.streams || []).find((stream) => stream.codec_type === 'video') || null;
}

/**
 * Duration in seconds from ffprobe output. MediaRecorder WebM files frequently have
 * no `format.duration`, so fall back to the stream duration and finally the last
 * video packet PTS.
 * @param {string} file
 * @param {object} probe
 * @returns {Promise<number>} seconds, or NaN when undeterminable
 */
export async function mediaDurationSeconds(file, probe) {
  const candidates = [Number(probe?.format?.duration)];
  for (const stream of probe?.streams || []) candidates.push(Number(stream.duration));
  const finite = candidates.filter((value) => Number.isFinite(value) && value > 0);
  if (finite.length > 0) return Math.max(...finite);
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'packet=pts_time',
        '-of', 'csv=p=0',
        file,
      ],
      { maxBuffer: 20 * 1024 * 1024, timeout: 30_000 },
    );
    const times = stdout
      .split('\n')
      .map((line) => Number.parseFloat(line.trim()))
      .filter((value) => Number.isFinite(value));
    return times.length > 0 ? Math.max(...times) : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

/**
 * Run ffprobe with `-count_frames` for formats that need an explicit count (GIF).
 * @param {string} file
 * @returns {Promise<number>} `nb_read_frames`, or NaN
 */
export async function countVideoFrames(file) {
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-count_frames',
        '-show_entries', 'stream=nb_read_frames',
        '-of', 'json',
        file,
      ],
      { maxBuffer: 20 * 1024 * 1024, timeout: 30_000 },
    );
    const parsed = JSON.parse(stdout);
    const value = Number(parsed?.streams?.[0]?.nb_read_frames);
    return Number.isFinite(value) ? value : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

// ---------------------------------------------------------------------------
// Layout assertions
// ---------------------------------------------------------------------------

/**
 * @param {import('playwright/test').Page} page
 * @returns {Promise<{ scrollWidth:number, clientWidth:number, innerWidth:number,
 *   bodyScrollWidth:number, scrollHeight:number, innerHeight:number }>}
 */
export async function horizontalOverflowMetrics(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
    visualViewportWidth: window.visualViewport
      ? Math.round(window.visualViewport.width)
      : null,
    bodyScrollWidth: document.body.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
}

/**
 * Assert the document has no horizontal overflow (390px mobile requirement).
 * @param {import('playwright/test').Page} page
 * @param {string} [label]
 * @returns {Promise<object>} metrics
 */
export async function expectNoHorizontalOverflow(page, label = 'page') {
  const metrics = await horizontalOverflowMetrics(page);
  // The layout viewport is documentElement.clientWidth (stable under mobile
  // emulation). window.innerWidth can inflate when the page already overflows
  // horizontally, so compare against the smaller of the two — a page that truly
  // fits has both equal.
  const layoutWidth = Math.min(metrics.clientWidth, metrics.innerWidth);
  expect(
    metrics.scrollWidth,
    `${label}: document.scrollWidth (${metrics.scrollWidth}px) exceeds the layout viewport ` +
      `(${layoutWidth}px; clientWidth=${metrics.clientWidth}, innerWidth=${metrics.innerWidth}, ` +
      `visualViewport=${metrics.visualViewportWidth}) — horizontal overflow.`,
  ).toBeLessThanOrEqual(layoutWidth + 1);
  return metrics;
}

/**
 * Resolve the primary controls that must meet the 44px touch-target requirement:
 * a palette swatch, a brush button, undo, redo, play/pause and an export control.
 * @param {import('playwright/test').Page} page
 * @returns {Promise<Array<{ name: string, locator: import('playwright/test').Locator }>>}
 */
export async function resolvePrimaryControls(page) {
  const controls = [];
  const swatches = await paletteSwatches(page);
  if (swatches.length > 0) controls.push({ name: 'palette swatch', locator: swatches[0].locator });
  const brushes = await brushButtons(page);
  if (brushes.length > 0) controls.push({ name: 'brush button', locator: brushes[0].locator });
  for (const [name, selectors] of Object.entries({
    undo: SELECTORS.undo,
    redo: SELECTORS.redo,
    playPause: SELECTORS.playPause,
  })) {
    const locator = await findVisible(page, selectors);
    if (locator) controls.push({ name, locator });
  }
  const exportControl = await findVisible(page, [
    ...SELECTORS.exportMenu,
    ...EXPORT_ITEM_SELECTORS.png,
    ...EXPORT_ITEM_SELECTORS.gif,
    ...EXPORT_ITEM_SELECTORS.video,
  ]);
  if (exportControl) controls.push({ name: 'export', locator: exportControl });
  return controls;
}
