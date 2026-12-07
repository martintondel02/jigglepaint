/**
 * Mobile specs — 390x844 touch viewport (Chromium mobile emulation):
 * layout must fit without horizontal scrolling, touch drawing must work through real
 * CDP touch events, and primary controls must meet 44x44px touch targets.
 *
 * Desktop layout coverage lives in smoke.spec.mjs / paint.spec.mjs at 1440x900.
 */
import { test, expect } from 'playwright/test';
import {
  attachConsoleCollector,
  canvasBox,
  canvasFingerprint,
  expectNoHorizontalOverflow,
  getProject,
  openApp,
  resolvePrimaryControls,
  screenshot,
  selectColor,
  touchDragStroke,
} from './helpers.mjs';

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
});

test.describe('JigglePaint mobile (390x844, touch)', () => {
  test('layout fits without horizontal overflow and the canvas is on screen', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    const metrics = await expectNoHorizontalOverflow(page, 'mobile 390x844');
    // The app may scroll vertically (toolbar panels stack below the canvas), so
    // only horizontal fit is asserted here.
    const layoutWidth = Math.min(metrics.clientWidth, metrics.innerWidth);

    const { box } = await canvasBox(page);
    expect(box.width, 'mobile canvas is too narrow to draw on').toBeGreaterThan(150);
    expect(box.x, 'canvas starts left of the viewport').toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, 'canvas overflows the viewport horizontally').toBeLessThanOrEqual(
      layoutWidth + 1,
    );
    const visibleWidth = Math.min(box.x + box.width, layoutWidth) - Math.max(box.x, 0);
    expect(
      visibleWidth / box.width,
      `only ${Math.round((visibleWidth / box.width) * 100)}% of the canvas is horizontally visible`,
    ).toBeGreaterThanOrEqual(0.9);

    const shot = await screenshot(page, 'mobile');
    test.info().annotations.push({ type: 'evidence', description: `mobile screenshot: ${shot}` });
    console.log(
      `[evidence] mobile layout scrollWidth=${metrics.scrollWidth}/${metrics.innerWidth} ` +
        `canvas=${Math.round(box.width)}x${Math.round(box.height)} screenshot=${shot}`,
    );
    consoleCollector.assertClean('mobile boot');
  });

  test('touch drag on the canvas draws a stroke with the selected palette colour', async ({
    page,
  }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    await selectColor(page, '#ff4d5e');
    await touchDragStroke(page, {
      points: [[0.2, 0.35], [0.45, 0.45], [0.7, 0.38]],
      perSegment: 8,
    });

    const project = await getProject(page);
    expect(project.strokes.length, 'touch drag should create a stroke').toBeGreaterThanOrEqual(1);
    const stroke = project.strokes.at(-1);
    expect(stroke.color.toLowerCase(), 'touch stroke should use the selected colour').toBe('#ff4d5e');
    expect(stroke.points.length, 'touch stroke should sample multiple touch-move points').toBeGreaterThanOrEqual(2);
    expect(stroke.erase ?? false).toBe(false);

    const fingerprint = await canvasFingerprint(page);
    expect(fingerprint.nonBg, 'touch drawing produced no painted pixels').toBeGreaterThan(50);

    const shot = await screenshot(page, 'mobile-drawing');
    test.info().annotations.push({
      type: 'evidence',
      description: `mobile drawing screenshot: ${shot}`,
    });
    console.log(
      `[evidence] touch stroke points=${stroke.points.length} color=${stroke.color} ` +
        `nonBg=${fingerprint.nonBg} screenshot=${shot}`,
    );
    consoleCollector.assertClean('during mobile touch drawing');
  });

  test('primary controls are reachable and meet 44x44px touch targets', async ({ page }) => {
    attachConsoleCollector(page);
    await openApp(page);

    const controls = await resolvePrimaryControls(page);
    const names = controls.map(({ name }) => name);
    expect(
      names,
      `Primary mobile controls missing: expected palette, brush, undo, redo, playPause, export; ` +
        `found [${names.join(', ')}]`,
    ).toEqual(
      expect.arrayContaining(['palette swatch', 'brush button', 'undo', 'redo', 'playPause', 'export']),
    );

    const metrics = await expectNoHorizontalOverflow(page, 'mobile 390x844 (controls)');
    const layoutWidth = Math.min(metrics.clientWidth, metrics.innerWidth);
    for (const { name, locator } of controls) {
      await expect(locator, `${name} should be visible/reachable on mobile`).toBeVisible();
      const box = await locator.boundingBox();
      expect(box, `${name} has no layout box`).toBeTruthy();
      const hitWidth = Math.min(box.width, box.x + box.width - Math.max(box.x, 0));
      expect(
        box.height,
        `${name} is ${box.width}x${box.height}px; primary controls need >=44px height for touch`,
      ).toBeGreaterThanOrEqual(44);
      expect(
        hitWidth,
        `${name} visible width is ${hitWidth}px; primary controls need >=44px width for touch`,
      ).toBeGreaterThanOrEqual(44);
      expect(
        box.x + box.width,
        `${name} extends beyond the 390px viewport (right edge ${box.x + box.width}px)`,
      ).toBeLessThanOrEqual(layoutWidth + 1);
    }
  });
});
