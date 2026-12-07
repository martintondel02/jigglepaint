/**
 * Color helpers and the JigglePaint palette.
 * All colors are stored as lowercase `#rrggbb` strings in the project model.
 */

/** Curated 18-color palette (ink, paper, then a candy rainbow). */
export const PALETTE = Object.freeze([
  '#1f1d2b', // ink
  '#fdfbf4', // paper
  '#ff4d5e', // red
  '#ff8c42', // orange
  '#ffd23f', // yellow
  '#b8f24a', // lime
  '#3ddc84', // green
  '#2ec4b6', // teal
  '#4cc9f0', // cyan
  '#4361ee', // blue
  '#7b5cff', // indigo
  '#b15cff', // purple
  '#ff7ad9', // pink
  '#ff3fa4', // magenta
  '#a9744f', // brown
  '#8a8fa3', // gray
  '#f6c6a8', // peach
  '#2d4a3e', // forest
]);

/** Selectable canvas background colors. */
export const BG_OPTIONS = Object.freeze([
  { id: 'paper', name: 'Paper', hex: '#fdfbf4' },
  { id: 'white', name: 'White', hex: '#ffffff' },
  { id: 'night', name: 'Night', hex: '#141222' },
  { id: 'sky', name: 'Sky', hex: '#dff1ff' },
  { id: 'blush', name: 'Blush', hex: '#ffe3f0' },
]);

export const DEFAULT_INK = '#1f1d2b';
export const DEFAULT_BG = '#fdfbf4';

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isHexColor(value) {
  return typeof value === 'string' && HEX_RE.test(value.trim());
}

/**
 * Normalize any valid CSS hex color to lowercase 6-digit form.
 * @param {unknown} value
 * @param {string} [fallback=DEFAULT_INK]
 * @returns {string}
 */
export function normalizeHex(value, fallback = DEFAULT_INK) {
  if (!isHexColor(value)) return fallback;
  let hex = String(value).trim().toLowerCase();
  if (hex.length === 4) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return hex;
}

/**
 * @param {string} hex 6-digit hex color
 * @returns {{r: number, g: number, b: number}}
 */
export function hexToRgb(hex) {
  const norm = normalizeHex(hex);
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

/**
 * @param {string} hex
 * @param {number} [alpha=1]
 * @returns {string} `rgba(r, g, b, a)`
 */
export function rgbaString(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Relative luminance (WCAG) of a hex color.
 * @param {string} hex
 * @returns {number} 0..1
 */
export function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Best readable foreground (ink or paper) for a background color.
 * @param {string} hex
 * @returns {string}
 */
export function contrastInk(hex) {
  return luminance(hex) > 0.45 ? DEFAULT_INK : '#fdfbf4';
}
