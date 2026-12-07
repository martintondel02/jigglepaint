/**
 * Animated brush definitions.
 *
 * A brush is a recipe for stamping along a stroke path. The renderer walks the
 * path, samples a deterministic wave per stamp and draws a pixel-art stamp.
 * All values are in logical pixels (the canvas is low-res and upscaled).
 */

/**
 * @typedef {object} BrushWave
 * @property {'sine'|'zigzag'|'boil'|'spray'} mode
 * @property {number} amp base perpendicular amplitude in logical px
 * @property {number} freq radians per logical px along the stroke
 * @property {number} speed radians per second of animation
 * @property {number} [boilFps] frame rate of the boiling jitter
 */

/**
 * @typedef {object} Brush
 * @property {string} id
 * @property {string} name
 * @property {string} hint short tooltip
 * @property {number} defaultSize
 * @property {number} spacing desired logical px between stamps at default size
 * @property {'square'|'disc'|'ring'|'dash'|'spray'} stamp
 * @property {BrushWave} wave
 * @property {number} pulse size oscillation strength (0..1)
 * @property {{period: number, duty: number}|null} dash skip pattern
 */

/** @type {ReadonlyArray<Brush>} */
export const BRUSHES = Object.freeze([
  Object.freeze({
    id: 'scribble',
    name: 'Scribble',
    hint: 'Classic wiggly line',
    defaultSize: 3,
    spacing: 1.6,
    stamp: 'disc',
    wave: Object.freeze({ mode: 'sine', amp: 1.5, freq: 0.045, speed: 3.2 }),
    pulse: 0,
    dash: null,
  }),
  Object.freeze({
    id: 'pencil',
    name: 'Pencil',
    hint: 'Crisp pixel line with a nervous boil',
    defaultSize: 1,
    spacing: 1.2,
    stamp: 'square',
    wave: Object.freeze({ mode: 'boil', amp: 0.9, freq: 0.05, speed: 2.4, boilFps: 9 }),
    pulse: 0,
    dash: null,
  }),
  Object.freeze({
    id: 'marker',
    name: 'Marker',
    hint: 'Chunky marker with a soft bounce',
    defaultSize: 6,
    spacing: 2.4,
    stamp: 'square',
    wave: Object.freeze({ mode: 'sine', amp: 1.1, freq: 0.03, speed: 2.1 }),
    pulse: 0.14,
    dash: null,
  }),
  Object.freeze({
    id: 'spray',
    name: 'Spray',
    hint: 'Fizzy spray of pixels',
    defaultSize: 3,
    spacing: 2.6,
    stamp: 'spray',
    wave: Object.freeze({ mode: 'spray', amp: 2.8, freq: 0.02, speed: 6 }),
    pulse: 0.1,
    dash: null,
  }),
  Object.freeze({
    id: 'bubbles',
    name: 'Bubbles',
    hint: 'Floating rings that breathe',
    defaultSize: 9,
    spacing: 6,
    stamp: 'ring',
    wave: Object.freeze({ mode: 'sine', amp: 1.8, freq: 0.02, speed: 2 }),
    pulse: 0.35,
    dash: null,
  }),
  Object.freeze({
    id: 'zigzag',
    name: 'Zigzag',
    hint: 'Springy sawtooth bounce',
    defaultSize: 3,
    spacing: 2,
    stamp: 'square',
    wave: Object.freeze({ mode: 'zigzag', amp: 4.4, freq: 0.09, speed: 4 }),
    pulse: 0,
    dash: null,
  }),
  Object.freeze({
    id: 'wobble',
    name: 'Wobble',
    hint: 'Big slow wavy ribbon',
    defaultSize: 5,
    spacing: 2.6,
    stamp: 'disc',
    wave: Object.freeze({ mode: 'sine', amp: 3.6, freq: 0.018, speed: 2.4 }),
    pulse: 0,
    dash: null,
  }),
  Object.freeze({
    id: 'dashes',
    name: 'Dashes',
    hint: 'Staccato dashed line',
    defaultSize: 3,
    spacing: 1.8,
    stamp: 'dash',
    wave: Object.freeze({ mode: 'sine', amp: 1.2, freq: 0.04, speed: 3.2 }),
    pulse: 0,
    dash: Object.freeze({ period: 3, duty: 2 }),
  }),
]);

/** @type {Map<string, Brush>} */
const BY_ID = new Map(BRUSHES.map((brush) => [brush.id, brush]));

export const DEFAULT_BRUSH_ID = 'scribble';

/**
 * @param {string} id
 * @returns {Brush}
 */
export function getBrush(id) {
  return BY_ID.get(id) || BY_ID.get(DEFAULT_BRUSH_ID);
}

/**
 * @param {unknown} id
 * @returns {boolean}
 */
export function isBrushId(id) {
  return typeof id === 'string' && BY_ID.has(id);
}

/**
 * Effective stamp spacing for a stroke of the given size.
 * @param {Brush} brush
 * @param {number} size logical px
 * @returns {number}
 */
export function stampSpacing(brush, size) {
  const ratio = Math.max(1, size) / brush.defaultSize;
  return Math.max(0.9, brush.spacing * Math.sqrt(ratio));
}

/**
 * Effective wave amplitude for a stroke of the given size.
 * @param {Brush} brush
 * @param {number} size logical px
 * @returns {number}
 */
export function waveAmplitude(brush, size) {
  const ratio = Math.max(1, size) / brush.defaultSize;
  return brush.wave.amp * Math.max(0.55, Math.min(2, Math.sqrt(ratio)));
}
