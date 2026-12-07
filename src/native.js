/**
 * Native (Capacitor / Android) bridge.
 *
 * The exact same static build runs in a plain browser and inside the Android
 * shell. Every native call is feature-detected through `window.Capacitor`,
 * which the Capacitor bridge injects on Android only, so nothing here can
 * break the web app.
 *
 * Capacitor plugins are accessed through `Capacitor.Plugins.*` (vanilla-JS
 * access), which keeps this app dependency-free at runtime.
 */

const THEME_EVENT = 'jiggle-theme';
const SHARE_TITLE = 'JigglePaint';

/** @returns {any} the Capacitor runtime, if present */
function capacitor() {
  return typeof window !== 'undefined' ? window.Capacitor : undefined;
}

/** @returns {boolean} true when running inside the Android/iOS shell */
export function isNativeApp() {
  try {
    const cap = capacitor();
    return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  } catch {
    return false;
  }
}

/** @param {string} name @returns {any} */
function plugin(name) {
  const cap = capacitor();
  return cap && cap.Plugins ? cap.Plugins[name] : undefined;
}

/** @returns {'light'|'dark'} */
function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/**
 * @param {'light'|'dark'} theme
 */
function applyStatusBarTheme(theme) {
  if (!isNativeApp()) return;
  const statusBar = plugin('StatusBar');
  if (!statusBar) return;
  const dark = theme === 'dark';
  try {
    // Style.Dark = light icons on a dark background.
    statusBar.setStyle?.({ style: dark ? 'DARK' : 'LIGHT' })?.catch?.(() => {});
    // Match the header colour so the status bar merges with the app chrome on
    // both edge-to-edge (Android 15+) and classic status bars.
    if (typeof statusBar.setBackgroundColor === 'function') {
      statusBar
        .setBackgroundColor({ color: dark ? '#221b31' : '#fdfbf4' })
        ?.catch?.(() => {});
    }
  } catch {
    /* status bar is cosmetic; never fail the app for it */
  }
}

/**
 * @param {Blob} blob
 * @returns {Promise<string>} base64 data without the `data:` prefix
 */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Could not read the exported file'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Wire up the native chrome: status bar, Android back button, theme sync.
 * @returns {Promise<boolean>} true when running natively
 */
export async function initNative() {
  if (!isNativeApp()) return false;
  document.documentElement.classList.add('is-native-app');
  document.documentElement.dataset.native = 'true';

  applyStatusBarTheme(currentTheme());
  window.addEventListener(THEME_EVENT, (event) => {
    applyStatusBarTheme(/** @type {CustomEvent} */ (event).detail?.theme);
  });

  const app = plugin('App');
  if (app) {
    try {
      await app.addListener('backButton', ({ canGoBack }) => {
        const openDialogs = Array.from(document.querySelectorAll('dialog[open]'));
        if (openDialogs.length > 0) {
          /** @type {HTMLDialogElement} */ (openDialogs[openDialogs.length - 1]).close();
          return;
        }
        if (canGoBack) {
          window.history.back();
          return;
        }
        app.exitApp?.().catch?.(() => {});
      });
    } catch {
      /* back-button handling is best-effort */
    }
  }
  return true;
}

/**
 * Hand an exported file (GIF/MP4/PNG) to Android: write it to the app cache and
 * open the system share sheet so it can be saved to Files/Photos or sent to any
 * app. Returns `delivered: false` when the caller should fall back to a web
 * download instead.
 *
 * @param {Blob} blob
 * @param {string} filename
 * @returns {Promise<{delivered: boolean, method: 'share'|'filesystem'|'none', error?: unknown}>}
 */
export async function deliverExportNative(blob, filename) {
  if (!isNativeApp()) return { delivered: false, method: 'none' };
  const filesystem = plugin('Filesystem');
  if (!filesystem) return { delivered: false, method: 'none' };
  try {
    const data = await blobToBase64(blob);
    await filesystem.writeFile({
      path: filename,
      data,
      directory: 'CACHE',
      recursive: true,
    });
    const uriResult = await filesystem.getUri({ path: filename, directory: 'CACHE' });
    const uri = uriResult?.uri;

    let shared = false;
    const share = plugin('Share');
    if (share && uri) {
      try {
        await share.share({
          title: SHARE_TITLE,
          text: 'Made with JigglePaint',
          dialogTitle: 'Save or share your drawing',
          files: [uri],
        });
        shared = true;
      } catch (error) {
        // Dismissing the share sheet is a normal outcome, not a failure.
        const message = String(error?.message || error || '').toLowerCase();
        shared = message.includes('cancel') || message.includes('abort');
      }
    }
    await hapticSuccess();
    return { delivered: true, method: shared ? 'share' : 'filesystem' };
  } catch (error) {
    return { delivered: false, method: 'none', error };
  }
}

/** Small haptic confirmation after a successful export. */
export async function hapticSuccess() {
  if (!isNativeApp()) return;
  try {
    await plugin('Haptics')?.impact?.({ style: 'MEDIUM' });
  } catch {
    /* haptics are optional */
  }
}

/**
 * Notify native code about a theme change (used by the status bar).
 * @param {'light'|'dark'} theme
 */
export function notifyThemeChange(theme) {
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { theme } }));
}

/* -------------------------------------------------------------------------- */
/* Export delivery: save to gallery, share (incl. Snapchat), copy, targets     */
/* -------------------------------------------------------------------------- */

/**
 * Best MIME type for a generated export.
 * @param {Blob} blob
 * @param {string} filename
 * @returns {string}
 */
export function mimeForBlob(blob, filename) {
  if (blob && typeof blob.type === 'string' && blob.type.includes('/')) return blob.type;
  const name = String(filename || '').toLowerCase();
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.mp4')) return 'video/mp4';
  if (name.endsWith('.webm')) return 'video/webm';
  return 'application/octet-stream';
}

/** @returns {boolean} true when the native gallery/share plugin is available */
export function isGallerySaveSupported() {
  return isNativeApp() && Boolean(plugin('ExportSaver'));
}

/**
 * Save an exported file to the Android gallery ("camera roll"):
 * Pictures/JigglePaint for GIF/PNG, Movies/JigglePaint for video.
 * @param {Blob} blob
 * @param {string} filename
 * @returns {Promise<{saved: boolean, uri?: string, location?: string}>}
 */
export async function saveExportToGalleryNative(blob, filename) {
  const saver = plugin('ExportSaver');
  if (!isNativeApp() || !saver) return { saved: false };
  const data = await blobToBase64(blob);
  const result = await saver.saveToGallery({
    data,
    filename,
    mimeType: mimeForBlob(blob, filename),
  });
  await hapticSuccess();
  return {
    saved: Boolean(result && result.saved),
    uri: result && result.uri,
    location: result && result.location,
  };
}

/**
 * Open the Android share sheet, or share straight to a specific app
 * (e.g. `com.snapchat.android`).
 * @param {Blob} blob
 * @param {string} filename
 * @param {string|null} [packageName]
 * @returns {Promise<{started: boolean, reason?: string}>}
 */
export async function shareExportNative(blob, filename, packageName = null) {
  const saver = plugin('ExportSaver');
  if (!isNativeApp() || !saver) return { started: false, reason: 'unsupported' };
  const data = await blobToBase64(blob);
  const result = await saver.share({
    data,
    filename,
    mimeType: mimeForBlob(blob, filename),
    packageName: packageName || null,
  });
  return { started: Boolean(result && result.started), reason: result && result.reason };
}

/**
 * Copy an export to the Android clipboard so it can be pasted into a chat.
 * @param {Blob} blob
 * @param {string} filename
 * @returns {Promise<{copied: boolean}>}
 */
export async function copyExportNative(blob, filename) {
  const saver = plugin('ExportSaver');
  if (!isNativeApp() || !saver) return { copied: false };
  const data = await blobToBase64(blob);
  const result = await saver.copyToClipboard({
    data,
    filename,
    mimeType: mimeForBlob(blob, filename),
  });
  return { copied: Boolean(result && result.copied) };
}

/**
 * Which known share-target apps are installed (Snapchat, Instagram, …)?
 * @returns {Promise<{apps: Record<string, boolean>}>}
 */
export async function getNativeShareTargets() {
  const saver = plugin('ExportSaver');
  if (!isNativeApp() || !saver) return { apps: {} };
  try {
    const result = await saver.getShareTargets();
    return { apps: (result && result.apps) || {} };
  } catch {
    return { apps: {} };
  }
}
