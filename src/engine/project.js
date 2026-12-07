/**
 * Project data model: the single source of truth for a JigglePaint drawing.
 * A project is plain JSON so it can be saved, autosaved and transferred to a
 * worker/Android WebView without special handling.
 */
import { DEFAULT_BG, normalizeHex } from './color.js';
import { isBrushId, DEFAULT_BRUSH_ID, getBrush } from './brushes.js';
import { randomSeed } from './noise.js';

export const PROJECT_VERSION = 1;
export const MIN_CANVAS_SIZE = 64;
export const MAX_CANVAS_SIZE = 1024;
export const MAX_STROKES = 4000;
export const MAX_POINTS_PER_STROKE = 4000;

/** @typedef {[number, number]} Point */

/**
 * @typedef {object} Stroke
 * @property {string} id
 * @property {string} brush
 * @property {string} color
 * @property {number} size
 * @property {number} seed
 * @property {boolean} erase
 * @property {Point[]} points
 */

/**
 * @typedef {object} ProjectSettings
 * @property {number} wiggle 0.2..2 amplitude multiplier
 * @property {number} speed 0.25..2.5 animation speed multiplier
 * @property {boolean} playing
 */

/**
 * @typedef {object} Project
 * @property {1} v
 * @property {number} width
 * @property {number} height
 * @property {string} bg
 * @property {Stroke[]} strokes
 * @property {ProjectSettings} settings
 */

/** Canvas size presets offered in the UI. */
export const CANVAS_PRESETS = Object.freeze([
  { id: 'small', name: 'Small · 256', width: 256, height: 256 },
  { id: 'classic', name: 'Classic · 320', width: 320, height: 320 },
  { id: 'large', name: 'Large · 512', width: 512, height: 512 },
  { id: 'wide', name: 'Wide · 384×216', width: 384, height: 216 },
]);

const DEFAULT_WIDTH = 320;
const DEFAULT_HEIGHT = 320;

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampInt(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampFloat(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/**
 * Create a fresh empty project.
 * @param {Partial<Project> & {width?: number, height?: number, bg?: string}} [overrides]
 * @returns {Project}
 */
export function createProject(overrides = {}) {
  const width = clampInt(overrides.width, MIN_CANVAS_SIZE, MAX_CANVAS_SIZE, DEFAULT_WIDTH);
  const height = clampInt(overrides.height, MIN_CANVAS_SIZE, MAX_CANVAS_SIZE, DEFAULT_HEIGHT);
  const settings = overrides.settings || {};
  /** @type {Project} */
  const project = {
    v: PROJECT_VERSION,
    width,
    height,
    bg: normalizeHex(overrides.bg, DEFAULT_BG),
    strokes: Array.isArray(overrides.strokes) ? overrides.strokes : [],
    settings: {
      wiggle: clampFloat(settings.wiggle, 0.2, 2, 1),
      speed: clampFloat(settings.speed, 0.25, 2.5, 1),
      playing: settings.playing !== false,
    },
  };
  return project;
}

/**
 * Deep clone a project (structuredClone when available).
 * @param {Project} project
 * @returns {Project}
 */
export function cloneProject(project) {
  if (typeof structuredClone === 'function') {
    return structuredClone(project);
  }
  return JSON.parse(JSON.stringify(project));
}

/**
 * Generate a short unique-ish stroke id.
 * @returns {string}
 */
export function newStrokeId() {
  const seed = randomSeed();
  return `s_${seed.toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
}

/**
 * Sanitize arbitrary stroke-like data into a valid Stroke, or null.
 * @param {unknown} raw
 * @param {number} width
 * @param {number} height
 * @returns {Stroke|null}
 */
export function sanitizeStroke(raw, width, height) {
  if (!raw || typeof raw !== 'object') return null;
  const source = /** @type {Record<string, unknown>} */ (raw);
  if (!Array.isArray(source.points)) return null;
  const points = [];
  for (const p of source.points) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push([
      Math.max(-8, Math.min(width + 8, x)),
      Math.max(-8, Math.min(height + 8, y)),
    ]);
    if (points.length >= MAX_POINTS_PER_STROKE) break;
  }
  if (points.length === 0) return null;
  const brush = isBrushId(source.brush) ? String(source.brush) : DEFAULT_BRUSH_ID;
  const erase = source.erase === true;
  const color = erase ? '#1f1d2b' : normalizeHex(source.color, '#1f1d2b');
  const size = clampInt(Number(source.size), 1, 48, getBrush(brush).defaultSize);
  const seed = Number.isFinite(Number(source.seed))
    ? Number(source.seed) >>> 0
    : randomSeed();
  const id = typeof source.id === 'string' && source.id.length > 0
    ? source.id
    : newStrokeId();
  return { id, brush, color, size, seed, erase, points };
}

/**
 * Validate and sanitize untrusted project JSON (localStorage, import file).
 * @param {unknown} raw
 * @returns {Project}
 * @throws {Error} when the data is not a usable project
 */
export function deserializeProject(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Project data is not an object.');
  }
  const source = /** @type {Record<string, unknown>} */ (raw);
  if (source.v !== undefined && Number(source.v) !== PROJECT_VERSION) {
    throw new Error(`Unsupported project version: ${String(source.v)}`);
  }
  const width = clampInt(Number(source.width), MIN_CANVAS_SIZE, MAX_CANVAS_SIZE, DEFAULT_WIDTH);
  const height = clampInt(Number(source.height), MIN_CANVAS_SIZE, MAX_CANVAS_SIZE, DEFAULT_HEIGHT);
  const strokes = [];
  if (Array.isArray(source.strokes)) {
    for (const rawStroke of source.strokes.slice(0, MAX_STROKES)) {
      const stroke = sanitizeStroke(rawStroke, width, height);
      if (stroke) strokes.push(stroke);
    }
  }
  const settings = /** @type {Record<string, unknown>} */ (source.settings || {});
  return createProject({
    width,
    height,
    bg: normalizeHex(source.bg, DEFAULT_BG),
    strokes,
    settings: {
      wiggle: clampFloat(Number(settings.wiggle), 0.2, 2, 1),
      speed: clampFloat(Number(settings.speed), 0.25, 2.5, 1),
      playing: settings.playing !== false,
    },
  });
}

/**
 * Serialize a project to a JSON string suitable for download/autosave.
 * @param {Project} project
 * @returns {string}
 */
export function serializeProject(project) {
  return JSON.stringify(project);
}

/**
 * @param {Project} project
 * @returns {number} number of strokes
 */
export function strokeCount(project) {
  return project.strokes.length;
}

/**
 * Distinct non-eraser colors used in a project.
 * @param {Project} project
 * @returns {string[]}
 */
export function usedColors(project) {
  const seen = new Set();
  for (const stroke of project.strokes) if (!stroke.erase) seen.add(stroke.color);
  return Array.from(seen);
}
