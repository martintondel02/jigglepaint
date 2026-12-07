/**
 * Deterministic export file-name helper.
 *
 * Uses the *local* wall-clock time of the supplied Date so names match what the
 * user sees, without colons (which are illegal on some filesystems).
 */

const EXTENSIONS = {
  gif: 'gif',
  video: 'webm',
  png: 'png',
  project: 'json',
};

/**
 * Build an export file name such as `jigglepaint-gif-20261207-225130.gif`.
 *
 * The timestamp uses local time (`getFullYear`, `getMonth`, ...); pass an explicit
 * Date in tests for deterministic output.
 *
 * @param {'gif'|'video'|'png'|'project'} kind
 * @param {Date} [date=new Date()] Timestamp source (must be a valid Date).
 * @returns {string} File name; for `video` the extension is `webm` because that is
 *   the safe default container, callers may override it using the recorder's
 *   reported mime type.
 */
export function exportFileName(kind, date = new Date()) {
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(EXTENSIONS, kind)) {
    throw new Error(
      `exportFileName: kind must be one of 'gif', 'video', 'png', 'project', received ${String(kind)}`,
    );
  }
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('exportFileName: date must be a valid Date instance');
  }
  /** @param {number} value */
  const pad = (value) => String(value).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `jigglepaint-${kind}-${stamp}.${EXTENSIONS[kind]}`;
}
