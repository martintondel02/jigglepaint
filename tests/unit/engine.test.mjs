/**
 * Unit tests for the JigglePaint engine (no DOM required).
 * Run with `npm test` (node --test).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TAU,
  clamp,
  hash32,
  hash3,
  mulberry32,
  rand01,
  triangleWave,
} from '../../src/engine/noise.js';
import { dist2, resamplePolyline, simplifyPath } from '../../src/engine/geometry.js';
import {
  BG_OPTIONS,
  PALETTE,
  contrastInk,
  hexToRgb,
  isHexColor,
  normalizeHex,
  rgbaString,
} from '../../src/engine/color.js';
import {
  BRUSHES,
  getBrush,
  isBrushId,
  stampSpacing,
  waveAmplitude,
} from '../../src/engine/brushes.js';
import {
  CANVAS_PRESETS,
  MAX_CANVAS_SIZE,
  MIN_CANVAS_SIZE,
  cloneProject,
  createProject,
  deserializeProject,
  newStrokeId,
  sanitizeStroke,
  serializeProject,
  usedColors,
} from '../../src/engine/project.js';
import { History } from '../../src/engine/history.js';

/* ----------------------------- noise ----------------------------- */

test('hash32 is deterministic and returns uint32 values', () => {
  assert.equal(hash32(42), hash32(42));
  for (const seed of [0, 1, 123, 0xffffffff, -7]) {
    const value = hash32(seed);
    assert.ok(Number.isInteger(value));
    assert.ok(value >= 0 && value <= 0xffffffff);
  }
  assert.notEqual(hash32(1), hash32(2));
});

test('hash3 mixes three inputs deterministically', () => {
  assert.equal(hash3(1, 2, 3), hash3(1, 2, 3));
  assert.notEqual(hash3(1, 2, 3), hash3(3, 2, 1));
});

test('rand01 stays in [0, 1) and is deterministic', () => {
  for (let seed = 0; seed < 100; seed += 1) {
    const value = rand01(seed);
    assert.ok(value >= 0 && value < 1);
    assert.equal(value, rand01(seed));
  }
});

test('mulberry32 produces a repeatable sequence', () => {
  const a = mulberry32(1234);
  const b = mulberry32(1234);
  for (let i = 0; i < 20; i += 1) assert.equal(a(), b());
});

test('triangleWave stays in range and has the expected shape', () => {
  for (let angle = -2 * TAU; angle < 2 * TAU; angle += 0.13) {
    const value = triangleWave(angle);
    assert.ok(value >= -1 && value <= 1);
  }
  assert.ok(Math.abs(triangleWave(0)) < 1e-9);
  assert.ok(Math.abs(triangleWave(Math.PI / 2) - 1) < 1e-9);
});

test('clamp bounds values', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-2, 0, 3), 0);
  assert.equal(clamp(1.5, 0, 3), 1.5);
});

/* ----------------------------- color ----------------------------- */

test('palette is a valid 18-color hex palette', () => {
  assert.equal(PALETTE.length, 18);
  const unique = new Set(PALETTE);
  assert.equal(unique.size, PALETTE.length);
  for (const hex of PALETTE) assert.ok(isHexColor(hex), `${hex} should be a hex color`);
});

test('background options are valid', () => {
  assert.ok(BG_OPTIONS.length >= 3);
  for (const option of BG_OPTIONS) assert.ok(isHexColor(option.hex));
});

test('normalizeHex expands shorthand and falls back on invalid input', () => {
  assert.equal(normalizeHex('#ABC'), '#aabbcc');
  assert.equal(normalizeHex('#FF4D5E'), '#ff4d5e');
  assert.equal(normalizeHex('not-a-color', '#ffffff'), '#ffffff');
  assert.equal(normalizeHex(null), '#1f1d2b');
});

test('hexToRgb parses channels', () => {
  assert.deepEqual(hexToRgb('#ff0000'), { r: 255, g: 0, b: 0 });
  assert.deepEqual(hexToRgb('#00ff80'), { r: 0, g: 255, b: 128 });
});

test('rgbaString produces valid css', () => {
  assert.equal(rgbaString('#ff0000', 0.5), 'rgba(255, 0, 0, 0.5)');
});

test('contrastInk picks readable ink or paper', () => {
  assert.equal(contrastInk('#ffffff'), '#1f1d2b');
  assert.equal(contrastInk('#1f1d2b'), '#fdfbf4');
});

/* ----------------------------- geometry ----------------------------- */

test('simplifyPath collapses a straight line to its endpoints', () => {
  const points = [];
  for (let x = 0; x <= 100; x += 5) points.push([x, 0]);
  assert.deepEqual(simplifyPath(points), [[0, 0], [100, 0]]);
});

test('simplifyPath keeps meaningful corners', () => {
  const points = [[0, 0], [10, 0], [20, 0], [20, 20], [20, 40]];
  const simplified = simplifyPath(points, 0.5);
  assert.ok(simplified.length >= 3);
  assert.deepEqual(simplified[0], [0, 0]);
  assert.deepEqual(simplified[simplified.length - 1], [20, 40]);
});

test('simplifyPath is a no-op for short paths', () => {
  assert.deepEqual(simplifyPath([[1, 2]]), [[1, 2]]);
  assert.deepEqual(simplifyPath([]), []);
});

test('resamplePolyline spaces samples evenly and hits endpoints', () => {
  const { items, length } = resamplePolyline([[0, 0], [100, 0]], 10);
  assert.ok(Math.abs(length - 100) < 1e-6);
  assert.equal(items.length, 11);
  assert.ok(Math.abs(items[0].x) < 1e-9);
  assert.ok(Math.abs(items[items.length - 1].x - 100) < 1e-6);
  for (const item of items) {
    assert.ok(Math.hypot(item.nx, item.ny) - 1 < 1e-6);
  }
});

test('resamplePolyline handles a single tap', () => {
  const { items, length } = resamplePolyline([[12, 34]], 4);
  assert.equal(items.length, 1);
  assert.deepEqual({ x: items[0].x, y: items[0].y }, { x: 12, y: 34 });
  assert.equal(length, 0);
});

test('resamplePolyline ignores duplicate points', () => {
  const { items } = resamplePolyline([[0, 0], [0, 0], [0, 0]], 5);
  assert.equal(items.length, 1);
});

test('dist2 measures squared distance', () => {
  assert.equal(dist2([0, 0], [3, 4]), 25);
});

/* ----------------------------- brushes ----------------------------- */

test('exactly 8 brushes with unique ids and valid ids resolve', () => {
  assert.equal(BRUSHES.length, 8);
  const expected = ['scribble', 'pencil', 'marker', 'spray', 'bubbles', 'zigzag', 'wobble', 'dashes'];
  assert.deepEqual(BRUSHES.map((brush) => brush.id), expected);
  for (const brush of BRUSHES) {
    assert.ok(isBrushId(brush.id));
    assert.equal(getBrush(brush.id), brush);
    assert.ok(brush.defaultSize >= 1);
    assert.ok(brush.spacing > 0);
    assert.ok(brush.wave.amp >= 0);
    assert.ok(brush.wave.freq > 0);
    assert.ok(brush.wave.speed > 0);
  }
});

test('getBrush falls back to scribble for unknown ids', () => {
  assert.equal(getBrush('nope').id, 'scribble');
});

test('spacing and amplitude scale with stroke size', () => {
  const brush = getBrush('marker');
  assert.ok(stampSpacing(brush, 12) >= stampSpacing(brush, 6));
  assert.ok(waveAmplitude(brush, 12) >= waveAmplitude(brush, 6));
  assert.ok(stampSpacing(brush, 1) > 0);
});

/* ----------------------------- project ----------------------------- */

test('createProject returns a sane default project', () => {
  const project = createProject();
  assert.equal(project.v, 1);
  assert.equal(project.width, 320);
  assert.equal(project.height, 320);
  assert.equal(project.bg, '#fdfbf4');
  assert.deepEqual(project.strokes, []);
  assert.equal(project.settings.playing, true);
  assert.equal(project.settings.wiggle, 1);
  assert.equal(project.settings.speed, 1);
});

test('createProject clamps canvas size and settings', () => {
  const big = createProject({ width: 5000, height: -20, settings: { wiggle: 99, speed: -1 } });
  assert.equal(big.width, MAX_CANVAS_SIZE);
  assert.equal(big.height, MIN_CANVAS_SIZE);
  assert.equal(big.settings.wiggle, 2);
  assert.equal(big.settings.speed, 0.25);
});

test('canvas presets are valid', () => {
  assert.ok(CANVAS_PRESETS.length >= 3);
  for (const preset of CANVAS_PRESETS) {
    assert.ok(preset.width >= MIN_CANVAS_SIZE && preset.width <= MAX_CANVAS_SIZE);
    assert.ok(preset.height >= MIN_CANVAS_SIZE && preset.height <= MAX_CANVAS_SIZE);
  }
});

test('cloneProject produces an independent copy', () => {
  const project = createProject();
  const clone = cloneProject(project);
  clone.strokes.push({ id: 'x' });
  assert.equal(project.strokes.length, 0);
  assert.notEqual(project.strokes, clone.strokes);
});

test('serialize/deserialize round-trips a project with strokes', () => {
  const project = createProject({ width: 256, height: 256, bg: '#dff1ff' });
  project.strokes.push({
    id: 's_test',
    brush: 'wobble',
    color: '#4361ee',
    size: 5,
    seed: 123456,
    erase: false,
    points: [[10, 20], [30, 40], [50, 20]],
  });
  const roundTripped = deserializeProject(JSON.parse(serializeProject(project)));
  assert.deepEqual(roundTripped, project);
});

test('deserializeProject rejects unusable data', () => {
  assert.throws(() => deserializeProject(null));
  assert.throws(() => deserializeProject('nope'));
  assert.throws(() => deserializeProject({ v: 99 }));
});

test('deserializeProject drops invalid strokes but keeps valid ones', () => {
  const project = deserializeProject({
    v: 1,
    width: 320,
    height: 320,
    bg: '#ffffff',
    strokes: [
      { points: 'not-an-array' },
      { points: [[1, 1], ['x', 2], [3, 3]] },
      { points: [[5, 5]], brush: 'nope', size: 999 },
    ],
    settings: { wiggle: 'x', speed: 1, playing: true },
  });
  assert.equal(project.strokes.length, 2);
  assert.deepEqual(project.strokes[1].points, [[5, 5]]);
  assert.equal(project.strokes[1].brush, 'scribble');
  assert.equal(project.strokes[1].size, 48);
});

test('sanitizeStroke validates and clamps a stroke', () => {
  const stroke = sanitizeStroke(
    { brush: 'bubbles', color: '#FF4D5E', size: 0, seed: 7, points: [[1, 2], [3, 4]] },
    320,
    320,
  );
  assert.equal(stroke.brush, 'bubbles');
  assert.equal(stroke.color, '#ff4d5e');
  assert.equal(stroke.size, 1);
  assert.equal(stroke.erase, false);
  assert.equal(stroke.points.length, 2);
  assert.equal(sanitizeStroke({ points: [] }, 320, 320), null);
  assert.equal(sanitizeStroke(null, 320, 320), null);
});

test('usedColors returns distinct, non-eraser colors in order', () => {
  const project = createProject();
  project.strokes.push(
    { id: 'a', brush: 'scribble', color: '#ff4d5e', size: 3, seed: 1, erase: false, points: [[0, 0]] },
    { id: 'b', brush: 'scribble', color: '#ff4d5e', size: 3, seed: 2, erase: false, points: [[1, 1]] },
    { id: 'c', brush: 'scribble', color: '#1f1d2b', size: 3, seed: 3, erase: true, points: [[2, 2]] },
    { id: 'd', brush: 'scribble', color: '#4361ee', size: 3, seed: 4, erase: false, points: [[3, 3]] },
  );
  assert.deepEqual(usedColors(project), ['#ff4d5e', '#4361ee']);
});

test('newStrokeId returns unique ids prefixed with s_', () => {
  const ids = new Set();
  for (let i = 0; i < 200; i += 1) {
    const id = newStrokeId();
    assert.match(id, /^s_[a-z0-9]+$/);
    ids.add(id);
  }
  assert.equal(ids.size, 200);
});

/* ----------------------------- history ----------------------------- */

test('history supports undo, redo, truncation and limits', () => {
  const project = createProject();
  const history = new History(5);
  history.reset(project);
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), false);

  project.strokes.push({ id: 'a', brush: 'scribble', color: '#000000', size: 1, seed: 1, erase: false, points: [[0, 0]] });
  history.record(project);
  assert.equal(history.canUndo(), true);

  const undone = history.undo();
  assert.equal(undone.strokes.length, 0);
  assert.equal(history.canRedo(), true);

  const redone = history.redo();
  assert.equal(redone.strokes.length, 1);

  history.undo();
  project.strokes.push({ id: 'b', brush: 'scribble', color: '#000000', size: 1, seed: 2, erase: false, points: [[1, 1]] });
  history.record(project);
  assert.equal(history.canRedo(), false);
});

test('history respects its step limit', () => {
  const project = createProject();
  const history = new History(3);
  history.reset(project);
  for (let i = 0; i < 10; i += 1) {
    project.strokes.push({ id: `s${i}`, brush: 'scribble', color: '#000000', size: 1, seed: i, erase: false, points: [[i, i]] });
    history.record(project);
  }
  let undos = 0;
  while (history.canUndo()) {
    history.undo();
    undos += 1;
  }
  assert.equal(undos, 2);
});
