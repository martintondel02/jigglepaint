/**
 * Browser persistence helpers: autosave, project files, downloads.
 * Everything is local-only; nothing leaves the device.
 */
import { deserializeProject, serializeProject } from './engine/project.js';

export const AUTOSAVE_KEY = 'jigglepaint.project.v1';

/**
 * @returns {Storage|null} localStorage when usable (not in private lockdown)
 */
function safeStorage() {
  try {
    const storage = globalThis.localStorage;
    const probe = '__jiggle_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

/**
 * Load the autosaved project, if any.
 * @returns {import('./engine/project.js').Project|null}
 */
export function loadAutosave() {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    return deserializeProject(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Persist the project locally.
 * @param {import('./engine/project.js').Project} project
 * @returns {boolean} true when written
 */
export function saveAutosave(project) {
  const storage = safeStorage();
  if (!storage) return false;
  try {
    storage.setItem(AUTOSAVE_KEY, serializeProject(project));
    return true;
  } catch {
    return false;
  }
}

export function clearAutosave() {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Trigger a browser download for a Blob.
 * @param {Blob} blob
 * @param {string} filename
 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Download the project as a `.jigglepaint.json` file.
 * @param {import('./engine/project.js').Project} project
 * @param {string} filename
 */
export function downloadProject(project, filename) {
  downloadBlob(
    new Blob([serializeProject(project)], { type: 'application/json' }),
    filename,
  );
}

/**
 * Read and validate a project JSON file chosen by the user.
 * @param {File} file
 * @returns {Promise<import('./engine/project.js').Project>}
 */
export async function readProjectFile(file) {
  const text = await file.text();
  return deserializeProject(JSON.parse(text));
}
