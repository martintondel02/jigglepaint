/**
 * Paint specs — real pointer interaction with the palette, brush picker and canvas,
 * then assertions against `window.__jiggle.getProject()` / `getState()` plus canvas
 * pixel fingerprints. Also covers undo/redo, animation (wiggle/play-pause) and the
 * eraser tool.
 *
 * @see docs/CONTRACTS.md — project data model + palette + brush ids.
 */
import { test, expect } from 'playwright/test';
import {
  BRUSH_IDS,
  attachConsoleCollector,
  canvasFingerprint,
  clickRedo,
  clickUndo,
  drawStroke,
  getProject,
  getState,
  openApp,
  screenshot,
  selectBrush,
  selectColor,
  setSliderValue,
  togglePlayPause,
  waitForCanvasChange,
  whenIdle,
} from './helpers.mjs';

const STROKES = [
  { color: '#ff4d5e', brush: 'scribble', points: [[0.12, 0.24], [0.32, 0.3], [0.52, 0.24]] },
  { color: '#2ec4b6', brush: 'marker', points: [[0.16, 0.5], [0.38, 0.46], [0.62, 0.52]] },
  { color: '#ffd23f', brush: 'spray', points: [[0.2, 0.72], [0.44, 0.66], [0.68, 0.74]] },
];

test.describe('JigglePaint painting', () => {
  test('draws three strokes with three palette colours via real pointer drags', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);
    const emptyProject = await getProject(page);
    expect(emptyProject.strokes.length, 'a fresh project should start empty').toBe(0);

    for (const stroke of STROKES) {
      await selectColor(page, stroke.color);
      await selectBrush(page, stroke.brush);
      await drawStroke(page, { points: stroke.points });
    }

    const project = await getProject(page);
    expect(project.strokes.length, 'three pointer drags should create three strokes').toBeGreaterThanOrEqual(3);
    const drawn = project.strokes.slice(-STROKES.length);
    expect(drawn.map((stroke) => stroke.color.toLowerCase())).toEqual(
      STROKES.map((stroke) => stroke.color.toLowerCase()),
    );
    expect(drawn.map((stroke) => stroke.brush)).toEqual(STROKES.map((stroke) => stroke.brush));
    for (const [index, stroke] of drawn.entries()) {
      expect(stroke.points.length, `stroke ${index} should keep its sampled pointer path`).toBeGreaterThanOrEqual(2);
      expect(stroke.erase ?? false, `stroke ${index} should be a paint stroke`).toBe(false);
      expect(stroke.size, `stroke ${index} should have a size from the brush default`).toBeGreaterThanOrEqual(1);
      expect(Number.isFinite(stroke.seed), `stroke ${index} should have a uint32 wiggle seed`).toBe(true);
      expect(stroke.id, `stroke ${index} should have a unique id`).toBeTruthy();
    }

    const fingerprint = await canvasFingerprint(page);
    expect(fingerprint.nonBg, 'canvas has no painted pixels after the drags').toBeGreaterThan(100);
    for (const stroke of STROKES) {
      expect(
        fingerprint.colors,
        `canvas pixels do not contain the drawn colour ${stroke.color}`,
      ).toContain(stroke.color.toLowerCase());
    }

    const state = await getState(page);
    expect(state.strokeCount, 'getState().strokeCount should track the project').toBe(
      project.strokes.length,
    );

    const shot = await screenshot(page, 'desktop-artwork');
    test.info().annotations.push({ type: 'evidence', description: `desktop artwork: ${shot}` });
    consoleCollector.assertClean('while painting');
  });

  test('every brush button switches the brush and paints with that brush', async ({ page }) => {
    attachConsoleCollector(page);
    await openApp(page);

    for (const brushId of BRUSH_IDS) {
      await selectBrush(page, brushId);
    }
    const lastBrush = BRUSH_IDS[BRUSH_IDS.length - 1];
    await selectColor(page, '#7b5cff');
    await drawStroke(page, { points: [[0.25, 0.4], [0.55, 0.45], [0.78, 0.4]] });
    const project = await getProject(page);
    expect(project.strokes.at(-1).brush, 'drawn stroke should use the last selected brush').toBe(
      lastBrush,
    );
    expect(project.strokes.at(-1).color.toLowerCase()).toBe('#7b5cff');

    await screenshot(page, 'feature-brushes');
  });

  test('undo and redo restore the stroke stack (buttons + Ctrl+Z)', async ({ page }) => {
    const consoleCollector = attachConsoleCollector(page);
    await openApp(page);

    await drawStroke(page, { points: [[0.2, 0.3], [0.5, 0.35]] });
    await drawStroke(page, { points: [[0.3, 0.6], [0.6, 0.65]] });
    const drawnCount = (await getProject(page)).strokes.length;
    expect(drawnCount, 'expected at least two strokes before undo').toBeGreaterThanOrEqual(2);

    await clickUndo(page);
    expect((await getProject(page)).strokes.length, 'undo should remove the last stroke').toBe(
      drawnCount - 1,
    );
    await clickUndo(page);
    expect((await getProject(page)).strokes.length, 'second undo should remove another stroke').toBe(
      drawnCount - 2,
    );
    await clickRedo(page);
    expect((await getProject(page)).strokes.length, 'redo should restore one stroke').toBe(
      drawnCount - 1,
    );
    await clickRedo(page);
    expect((await getProject(page)).strokes.length, 'second redo should restore the stroke stack').toBe(
      drawnCount,
    );

    // Keyboard shortcut smoke: Ctrl+Z must undo like the toolbar button.
    await page.keyboard.press('Control+z');
    await whenIdle(page);
    expect(
      (await getProject(page)).strokes.length,
      'Ctrl+Z should undo the last stroke',
    ).toBe(drawnCount - 1);

    consoleCollector.assertClean('during undo/redo');
  });

  test('wiggle animation runs, play/pause freezes it, and sliders update state', async ({ page }) => {
    attachConsoleCollector(page);
    await openApp(page);
    await selectColor(page, '#ff3fa4');
    await selectBrush(page, 'bubbles');
    await drawStroke(page, { points: [[0.25, 0.35], [0.5, 0.45], [0.75, 0.35]] });

    let state = await getState(page);
    if (!state.playing) {
      state = await togglePlayPause(page);
    }
    expect(state.playing, 'animation should be playing for the wiggle assertion').toBe(true);

    const animation = await waitForCanvasChange(page, { timeout: 5_000 });
    expect(
      animation.changed,
      'canvas pixels did not change over time while playing — the wiggle animation is not running',
    ).toBe(true);

    // Pause: pixels must freeze.
    await togglePlayPause(page);
    await expect
      .poll(async () => (await getState(page)).playing, {
        message: 'play/pause button did not pause the animation',
        timeout: 3_000,
      })
      .toBe(false);
    const frozenA = await canvasFingerprint(page);
    await page.waitForTimeout(400);
    const frozenB = await canvasFingerprint(page);
    expect(frozenB.hash, 'canvas pixels changed while paused — pause does not freeze rendering').toBe(
      frozenA.hash,
    );

    // Resume: pixels must move again.
    await togglePlayPause(page);
    const resumed = await waitForCanvasChange(page, { timeout: 5_000 });
    expect(resumed.changed, 'canvas pixels did not change after resuming').toBe(true);

    // Sliders drive state (wiggle/speed multipliers ~0.2..2 per contract).
    await setSliderValue(page, 'wiggle', 2);
    state = await getState(page);
    expect(state.wiggle, 'wiggle slider did not update state.wiggle').toBeCloseTo(2, 1);
    await setSliderValue(page, 'speed', 1.5);
    state = await getState(page);
    expect(state.speed, 'speed slider did not update state.speed').toBeCloseTo(1.5, 1);

    const animatedAgain = await waitForCanvasChange(page, { timeout: 5_000 });
    expect(animatedAgain.changed, 'animation stopped after changing wiggle/speed').toBe(true);

    await screenshot(page, 'feature-animation');
  });

  test('eraser tool stamps erase strokes through the contract tool hook', async ({ page }) => {
    attachConsoleCollector(page);
    await openApp(page);
    await selectColor(page, '#3ddc84');
    await selectBrush(page, 'marker');
    // A thick horizontal band gives the eraser plenty of pixels to remove.
    await drawStroke(page, { points: [[0.15, 0.45], [0.5, 0.45], [0.85, 0.45]], perSegment: 10 });
    const before = await canvasFingerprint(page);
    expect(before.nonBg, 'paint stroke produced no pixels before erasing').toBeGreaterThan(100);

    await page.evaluate(() => window.__jiggle.setTool('eraser'));
    await whenIdle(page);
    const state = await getState(page);
    expect(state.tool, 'setTool("eraser") should update state.tool').toBe('eraser');

    // Real drags over the painted band with the eraser; retry once if the wiggle
    // animation happened to move enough pixels out from under the first pass.
    let after = before;
    for (let attempt = 0; attempt < 3 && after.nonBg >= before.nonBg; attempt += 1) {
      await drawStroke(page, { points: [[0.15, 0.45], [0.5, 0.45], [0.85, 0.45]], perSegment: 12 });
      after = await canvasFingerprint(page);
    }
    const project = await getProject(page);
    const eraseStrokes = project.strokes.filter((stroke) => stroke.erase === true);
    expect(eraseStrokes.length, 'pointer drags with the eraser tool should stamp erase strokes').toBeGreaterThanOrEqual(1);
    expect(
      project.strokes.at(-1).erase,
      'the last stroke drawn with the eraser tool must carry erase:true',
    ).toBe(true);
    expect(after.nonBg, 'erasing the painted band should reduce non-background pixels').toBeLessThan(
      before.nonBg,
    );
  });
});
