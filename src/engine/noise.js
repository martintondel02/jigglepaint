/**
 * Deterministic pseudo-random helpers.
 * Everything the renderer animates must be reproducible from a seed so that
 * exported frames match what the user sees on screen.
 */

export const TAU = Math.PI * 2;

/**
 * Fast deterministic 32-bit integer hash (xorshift-style finalizer).
 * @param {number} x
 * @returns {number} unsigned 32-bit integer
 */
export function hash32(x) {
  let h = x | 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Hash three integers into one deterministic 32-bit value.
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @returns {number} unsigned 32-bit integer
 */
export function hash3(a, b, c) {
  return hash32(hash32(a | 0) ^ Math.imul(b | 0, 0x9e3779b1) ^ Math.imul(c | 0, 0x85ebca6b));
}

/**
 * Deterministic float in [0, 1) for a given seed.
 * @param {number} seed
 * @returns {number}
 */
export function rand01(seed) {
  return hash32(seed | 0) / 4294967296;
}

/**
 * Deterministic float in [min, max) for a given seed.
 * @param {number} seed
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function randRange(seed, min, max) {
  return min + rand01(seed) * (max - min);
}

/**
 * Small seeded PRNG; used for one-shot choices (stroke seeds, ids), not for
 * per-frame animation (prefer hash-based sampling there).
 * @param {number} seed
 * @returns {() => number} generator returning floats in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Triangular wave in [-1, 1] with period TAU radians.
 * @param {number} radians
 * @returns {number}
 */
export function triangleWave(radians) {
  const p = ((radians / TAU) % 1 + 1) % 1;
  if (p < 0.25) return p * 4;
  if (p < 0.75) return 2 - p * 4;
  return p * 4 - 4;
}

/**
 * Clamp a number into [min, max].
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/**
 * Pick a random unsigned 32-bit seed (crypto when available).
 * @returns {number}
 */
export function randomSeed() {
  const g = globalThis.crypto;
  if (g && typeof g.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    g.getRandomValues(buf);
    return buf[0] >>> 0;
  }
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}
