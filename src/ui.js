/**
 * UI layer for JigglePaint.
 *
 * Builds the dynamic controls (palette, brush picker, background swatches,
 * export options), binds every event, and owns dialogs/toasts. Application
 * state lives in `app.js`; this module only mutates it through its public
 * methods and then calls `sync()` to reflect it in the DOM.
 */
import { BG_OPTIONS, PALETTE, contrastInk, rgbaString } from './engine/color.js';
import { BRUSHES } from './engine/brushes.js';
import { CANVAS_PRESETS } from './engine/project.js';
import { drawBrushSample } from './engine/renderer.js';
import { mimeForBlob } from './native.js';

const PREVIEW_WIDTH = 120;
const PREVIEW_HEIGHT = 34;

/** @param {number} bytes @returns {string} */
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** @param {number} value @param {number} min @param {number} max @returns {number} */
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** @param {HTMLElement} element @returns {HTMLElement} */
function must(element) {
  if (!element) throw new Error('JigglePaint UI element missing');
  return element;
}

/**
 * @typedef {object} ExportFormatField
 * @property {string} key
 * @property {string} label
 * @property {Array<{value: number, label: string}>} choices
 */

export function initUI(app) {
  const $ = (id) => must(document.getElementById(id));

  const refs = {
    app: document.getElementById('app'),
    palette: $('palette'),
    customColor: /** @type {HTMLInputElement} */ ($('custom-color')),
    brushes: $('brushes'),
    brushSize: /** @type {HTMLInputElement} */ ($('brush-size')),
    brushSizeValue: $('brush-size-value'),
    toolBrush: $('tool-brush'),
    toolEraser: $('tool-eraser'),
    undo: $('btn-undo'),
    redo: $('btn-redo'),
    play: $('btn-play'),
    themeToggle: $('btn-theme'),
    themeIconSun: /** @type {HTMLElement} */ (document.querySelector('#btn-theme .icon-sun')),
    themeIconMoon: /** @type {HTMLElement} */ (document.querySelector('#btn-theme .icon-moon')),
    exportBtn: $('btn-export'),
    playIconPause: /** @type {HTMLElement} */ (document.querySelector('#btn-play .icon-pause')),
    playIconPlay: /** @type {HTMLElement} */ (document.querySelector('#btn-play .icon-play')),
    canvasShell: $('canvas-shell'),
    canvasFrame: $('canvas-frame'),
    canvasHint: $('canvas-hint'),
    brushCursor: $('brush-cursor'),
    wiggle: /** @type {HTMLInputElement} */ ($('wiggle')),
    wiggleValue: $('wiggle-value'),
    speed: /** @type {HTMLInputElement} */ ($('speed')),
    speedValue: $('speed-value'),
    bgSwatches: $('bg-swatches'),
    canvasSize: /** @type {HTMLSelectElement} */ ($('canvas-size')),
    saveProject: $('btn-save-project'),
    loadProject: $('btn-load-project'),
    projectFile: /** @type {HTMLInputElement} */ ($('project-file')),
    clear: $('btn-clear'),
    statusLine: $('status-line'),
    exportDialog: /** @type {HTMLDialogElement} */ ($('export-dialog')),
    exportClose: $('btn-export-close'),
    exportOptions: $('export-options'),
    exportProgress: $('export-progress'),
    exportProgressBar: $('export-progress-bar'),
    exportProgressLabel: $('export-progress-label'),
    exportNote: $('export-note'),
    exportRun: $('btn-export-run'),
    exportCancel: $('btn-export-cancel'),
    exportTabs: /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll('.export-tab'))),
    confirmDialog: /** @type {HTMLDialogElement} */ ($('confirm-dialog')),
    confirmTitle: $('confirm-title'),
    confirmText: $('confirm-text'),
    confirmOk: $('confirm-ok'),
    confirmCancel: $('confirm-cancel'),
    exportResultDialog: /** @type {HTMLDialogElement} */ ($('export-result-dialog')),
    exportResultTitle: $('export-result-title'),
    exportResultPreview: $('export-result-preview'),
    exportResultMeta: $('export-result-meta'),
    resultSave: $('btn-result-save'),
    resultCopy: $('btn-result-copy'),
    resultShare: $('btn-result-share'),
    resultSnapchat: $('btn-result-snapchat'),
    resultClose: $('btn-result-close'),
    resultDone: $('btn-result-done'),
    toast: $('toast'),
  };

  /** @type {Map<string, HTMLButtonElement>} */
  const paletteButtons = new Map();
  /** @type {Map<string, HTMLButtonElement>} */
  const brushButtons = new Map();
  /** @type {Map<string, HTMLCanvasElement>} */
  const previewCanvases = new Map();
  /** @type {HTMLButtonElement[]} */
  const bgButtons = [];

  const state = {
    /** @type {'gif'|'video'|'png'} */
    exportFormat: 'gif',
    exportOptions: {
      gif: { fps: 12, duration: 2, scale: 2, maxColors: 128 },
      video: { fps: 30, duration: 2, scale: 2 },
      png: { scale: 2 },
    },
    /** @type {{supported: boolean, mimeType: string|null, label: string}|null} */
    videoInfo: null,
    /** @type {{blob: Blob, filename: string, mimeType: string}|null} */
    exportResult: null,
    resultObjectUrl: '',
    toastTimer: 0,
    abortController: null,
    exporting: false,
    sizeObserver: null,
  };

  /* ----------------------------- build controls ----------------------------- */

  for (const hex of PALETTE) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swatch';
    button.dataset.color = hex;
    button.style.setProperty('--swatch', hex);
    button.style.setProperty('--swatch-check', contrastInk(hex));
    button.setAttribute('aria-label', `Color ${hex}`);
    button.setAttribute('aria-pressed', 'false');
    button.title = hex;
    paletteButtons.set(hex, button);
    refs.palette.appendChild(button);
  }

  for (const [index, brush] of BRUSHES.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'brush-btn';
    button.dataset.brush = brush.id;
    button.title = `${brush.name} — ${brush.hint} (${index + 1})`;
    button.setAttribute('aria-label', `${brush.name} brush. ${brush.hint}`);
    button.setAttribute('aria-pressed', 'false');

    const canvas = document.createElement('canvas');
    canvas.width = PREVIEW_WIDTH;
    canvas.height = PREVIEW_HEIGHT;
    canvas.className = 'brush-preview';
    canvas.setAttribute('aria-hidden', 'true');

    const name = document.createElement('span');
    name.className = 'brush-name';
    name.textContent = brush.name;

    button.append(canvas, name);
    brushButtons.set(brush.id, button);
    previewCanvases.set(brush.id, canvas);
    refs.brushes.appendChild(button);
  }

  for (const option of BG_OPTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bg-swatch';
    button.dataset.bg = option.hex;
    button.style.setProperty('--swatch', option.hex);
    button.style.setProperty('--swatch-check', contrastInk(option.hex));
    button.setAttribute('aria-label', `${option.name} background`);
    button.setAttribute('aria-pressed', 'false');
    button.title = `${option.name} background`;
    bgButtons.push(button);
    refs.bgSwatches.appendChild(button);
  }

  buildCanvasSizeOptions();

  /* ----------------------------- events ----------------------------- */

  refs.palette.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-color]') : null;
    if (button) app.setColor(String(button.dataset.color));
  });

  refs.customColor.addEventListener('input', () => {
    app.setColor(refs.customColor.value);
  });

  refs.brushes.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-brush]') : null;
    if (button) app.setBrush(String(button.dataset.brush));
  });

  refs.brushSize.addEventListener('input', () => {
    app.setBrushSize(Number(refs.brushSize.value));
  });

  refs.toolBrush.addEventListener('click', () => app.setTool('brush'));
  refs.toolEraser.addEventListener('click', () => app.setTool('eraser'));
  refs.undo.addEventListener('click', () => app.undo());
  refs.redo.addEventListener('click', () => app.redo());
  refs.play.addEventListener('click', () => app.togglePlaying());
  refs.exportBtn.addEventListener('click', () => openExportDialog());

  refs.wiggle.addEventListener('input', () => {
    app.setWiggle(Number(refs.wiggle.value));
    refs.wiggleValue.textContent = `${Math.round(Number(refs.wiggle.value) * 100)}%`;
  });

  refs.speed.addEventListener('input', () => {
    app.setSpeed(Number(refs.speed.value));
    refs.speedValue.textContent = `${Math.round(Number(refs.speed.value) * 100)}%`;
  });

  refs.bgSwatches.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-bg]') : null;
    if (button) app.setBg(String(button.dataset.bg));
  });

  refs.canvasSize.addEventListener('change', () => {
    const [width, height] = refs.canvasSize.value.split('x').map(Number);
    if (Number.isFinite(width) && Number.isFinite(height)) {
      app.requestCanvasSize(width, height).finally(() => syncCanvasSizeSelect());
    }
  });

  refs.saveProject.addEventListener('click', () => app.saveProjectFile());
  refs.loadProject.addEventListener('click', () => refs.projectFile.click());
  refs.projectFile.addEventListener('change', () => {
    const file = refs.projectFile.files && refs.projectFile.files[0];
    if (file) app.loadProjectFile(file);
    refs.projectFile.value = '';
  });
  refs.clear.addEventListener('click', () => app.requestClear());

  /* ----------------------------- theme (light / dark) ----------------------------- */

  const THEME_KEY = 'jigglepaint.theme';
  const darkMedia =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  /** @returns {'light'|'dark'} */
  function getTheme() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  /** @returns {'light'|'dark'|null} the user's explicit choice, if any */
  function storedTheme() {
    try {
      const value = localStorage.getItem(THEME_KEY);
      return value === 'dark' || value === 'light' ? value : null;
    } catch {
      return null;
    }
  }

  function syncThemeButton() {
    const dark = getTheme() === 'dark';
    const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    refs.themeToggle.setAttribute('aria-label', label);
    refs.themeToggle.setAttribute('aria-pressed', String(dark));
    refs.themeToggle.title = `${label} (T)`;
    if (refs.themeIconSun) refs.themeIconSun.hidden = !dark;
    if (refs.themeIconMoon) refs.themeIconMoon.hidden = dark;
  }

  /**
   * @param {'light'|'dark'} theme
   * @param {{persist?: boolean, announce?: boolean}} [options]
   */
  function setTheme(theme, options = {}) {
    const { persist = true, announce = false } = options;
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* private mode: theme still applies for this session */
      }
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#151020' : '#f7efdf');
    syncThemeButton();
    // Let the native shell (Android status bar) follow the theme.
    window.dispatchEvent(new CustomEvent('jiggle-theme', { detail: { theme: next } }));
    if (announce) setStatus(next === 'dark' ? 'Dark mode on' : 'Light mode on');
  }

  function toggleTheme() {
    setTheme(getTheme() === 'dark' ? 'light' : 'dark', { persist: true, announce: true });
  }

  refs.themeToggle.addEventListener('click', toggleTheme);

  // Follow the OS theme until the user makes an explicit choice.
  if (darkMedia) {
    const onSystemThemeChange = (event) => {
      if (!storedTheme()) setTheme(event.matches ? 'dark' : 'light', { persist: false });
    };
    if (typeof darkMedia.addEventListener === 'function') {
      darkMedia.addEventListener('change', onSystemThemeChange);
    } else if (typeof darkMedia.addListener === 'function') {
      darkMedia.addListener(onSystemThemeChange);
    }
  }

  /* ----------------------------- keyboard shortcuts ----------------------------- */

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey) return;
    const target = event.target;
    const inFormField =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable);
    if (inFormField) return;

    const modifier = event.ctrlKey || event.metaKey;
    const dialogOpen = Boolean(document.querySelector('dialog[open]'));
    if (modifier && event.key.toLowerCase() === 'z') {
      if (dialogOpen) return;
      event.preventDefault();
      if (event.shiftKey) app.redo();
      else app.undo();
      return;
    }
    if (modifier && event.key.toLowerCase() === 'y') {
      if (dialogOpen) return;
      event.preventDefault();
      app.redo();
      return;
    }
    if (dialogOpen) return;

    const key = event.key.toLowerCase();
    if (key === 'b') {
      event.preventDefault();
      app.setTool('brush');
    } else if (key === 'e') {
      event.preventDefault();
      app.setTool('eraser');
    } else if (key === 't') {
      event.preventDefault();
      toggleTheme();
    } else if (event.key === ' ' && !(target instanceof HTMLElement && target.tagName === 'BUTTON')) {
      event.preventDefault();
      app.togglePlaying();
    } else if (/^[1-8]$/.test(event.key)) {
      const brush = BRUSHES[Number(event.key) - 1];
      if (brush) app.setBrush(brush.id);
    }
  });

  /* ----------------------------- export dialog ----------------------------- */

  for (const tab of refs.exportTabs) {
    tab.addEventListener('click', () => {
      if (tab.disabled) return;
      selectFormat(/** @type {'gif'|'video'|'png'} */ (tab.dataset.format));
    });
  }

  refs.exportClose.addEventListener('click', () => closeExportDialog());
  refs.exportCancel.addEventListener('click', () => {
    if (state.exporting) {
      state.abortController?.abort();
    } else {
      closeExportDialog();
    }
  });
  refs.exportRun.addEventListener('click', () => runExport());

  refs.exportDialog.addEventListener('click', (event) => {
    if (event.target === refs.exportDialog) closeExportDialog();
  });
  refs.exportDialog.addEventListener('cancel', (event) => {
    if (state.exporting) {
      event.preventDefault();
      state.abortController?.abort();
    }
  });
  refs.exportDialog.addEventListener('close', () => {
    hideProgress();
  });

  /* ----------------------------- responsive canvas fitting ----------------------------- */

  function fitCanvas() {
    const width = app.project.width;
    const height = app.project.height;
    const shell = refs.canvasShell;
    const availableWidth = Math.max(80, shell.clientWidth - 12);
    const availableHeight = Math.max(120, shell.clientHeight - 12);
    let scale = Math.min(availableWidth / width, availableHeight / height);
    if (!Number.isFinite(scale) || scale <= 0) scale = 1;
    const cssWidth = Math.max(64, Math.floor(width * scale));
    const cssHeight = Math.max(64, Math.floor(height * scale));
    app.canvas.style.width = `${cssWidth}px`;
    app.canvas.style.height = `${cssHeight}px`;
    hideBrushCursor();
  }

  if (typeof ResizeObserver === 'function') {
    state.sizeObserver = new ResizeObserver(() => fitCanvas());
    state.sizeObserver.observe(refs.canvasShell);
  }
  window.addEventListener('resize', fitCanvas);
  window.addEventListener('orientationchange', () => setTimeout(fitCanvas, 120));

  /* ----------------------------- brushes preview ----------------------------- */

  /**
   * @param {string} color
   */
  function updateBrushPreviews(color) {
    for (const [id, canvas] of previewCanvases) {
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.clearRect(0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);
      drawBrushSample(ctx, id, color, PREVIEW_WIDTH, PREVIEW_HEIGHT, 0.45);
    }
  }

  /* ----------------------------- sync ----------------------------- */

  function sync() {
    const project = app.project;
    const uiState = app.state;

    for (const [hex, button] of paletteButtons) {
      const selected = uiState.tool === 'brush' && uiState.color === hex;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    if (refs.customColor.value !== uiState.color) refs.customColor.value = uiState.color;

    for (const [id, button] of brushButtons) {
      button.classList.toggle('is-active', id === uiState.brush);
      button.setAttribute('aria-pressed', String(id === uiState.brush));
    }

    if (document.activeElement !== refs.brushSize) {
      refs.brushSize.value = String(uiState.size);
    }
    refs.brushSizeValue.textContent = String(uiState.size);

    refs.toolBrush.classList.toggle('is-active', uiState.tool === 'brush');
    refs.toolBrush.setAttribute('aria-pressed', String(uiState.tool === 'brush'));
    refs.toolEraser.classList.toggle('is-active', uiState.tool === 'eraser');
    refs.toolEraser.setAttribute('aria-pressed', String(uiState.tool === 'eraser'));

    refs.undo.disabled = !app.canUndo();
    refs.redo.disabled = !app.canRedo();

    const playing = project.settings.playing;
    refs.play.setAttribute('aria-pressed', String(playing));
    refs.play.setAttribute('aria-label', playing ? 'Pause animation' : 'Play animation');
    refs.play.title = playing ? 'Pause animation (Space)' : 'Play animation (Space)';
    if (refs.playIconPause) refs.playIconPause.hidden = !playing;
    if (refs.playIconPlay) refs.playIconPlay.hidden = playing;

    if (document.activeElement !== refs.wiggle) refs.wiggle.value = String(project.settings.wiggle);
    refs.wiggleValue.textContent = `${Math.round(project.settings.wiggle * 100)}%`;
    if (document.activeElement !== refs.speed) refs.speed.value = String(project.settings.speed);
    refs.speedValue.textContent = `${Math.round(project.settings.speed * 100)}%`;

    for (const button of bgButtons) {
      const selected = button.dataset.bg === project.bg;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    }

    syncCanvasSizeSelect();
    refs.canvasHint.classList.toggle('is-hidden', project.strokes.length > 0);
    // The hint sits on the artwork, not the UI: keep it readable on every bg.
    refs.canvasHint.style.color = rgbaString(contrastInk(project.bg), 0.55);
    syncThemeButton();
  }

  function buildCanvasSizeOptions() {
    const fragment = document.createDocumentFragment();
    for (const preset of CANVAS_PRESETS) {
      const option = document.createElement('option');
      option.value = `${preset.width}x${preset.height}`;
      option.textContent = preset.name;
      fragment.appendChild(option);
    }
    refs.canvasSize.appendChild(fragment);
  }

  function syncCanvasSizeSelect() {
    const value = `${app.project.width}x${app.project.height}`;
    let custom = refs.canvasSize.querySelector('option[data-custom]');
    const hasPreset = Array.from(refs.canvasSize.options).some(
      (option) => option.value === value && !option.dataset.custom,
    );
    if (!hasPreset) {
      if (!custom) {
        custom = document.createElement('option');
        custom.dataset.custom = 'true';
        refs.canvasSize.appendChild(custom);
      }
      custom.value = value;
      custom.textContent = `Custom · ${app.project.width}×${app.project.height}`;
    } else if (custom) {
      custom.remove();
    }
    refs.canvasSize.value = value;
  }

  /* ----------------------------- status / toast / cursor ----------------------------- */

  /** @param {string} text */
  function setStatus(text) {
    refs.statusLine.textContent = text;
  }

  /**
   * @param {string} message
   * @param {{error?: boolean, duration?: number}} [options]
   */
  function toast(message, options = {}) {
    const { error = false, duration = 2800 } = options;
    clearTimeout(state.toastTimer);
    refs.toast.textContent = message;
    refs.toast.classList.toggle('is-error', error);
    refs.toast.hidden = false;
    state.toastTimer = window.setTimeout(() => {
      refs.toast.hidden = true;
    }, duration);
  }

  function hideHint() {
    refs.canvasHint.classList.add('is-hidden');
  }

  /**
   * @param {[number, number]|null} point logical canvas coordinates
   * @param {number} size brush size in logical px
   */
  function showBrushCursor(point, size) {
    if (!point) {
      hideBrushCursor();
      return;
    }
    const logicalWidth = app.project.width;
    const cssWidth = app.canvas.clientWidth || 1;
    const scale = cssWidth / logicalWidth;
    const diameter = clamp(size * scale, 8, 240);
    refs.brushCursor.hidden = false;
    refs.brushCursor.style.width = `${diameter}px`;
    refs.brushCursor.style.height = `${diameter}px`;
    refs.brushCursor.style.left = `${point[0] * scale}px`;
    refs.brushCursor.style.top = `${point[1] * scale}px`;
  }

  function hideBrushCursor() {
    refs.brushCursor.hidden = true;
  }

  /* ----------------------------- confirm dialog ----------------------------- */

  /**
   * @param {{title?: string, text?: string, okLabel?: string}} options
   * @returns {Promise<boolean>}
   */
  function confirm(options = {}) {
    const { title = 'Are you sure?', text = '', okLabel = 'OK' } = options;
    return new Promise((resolve) => {
      refs.confirmTitle.textContent = title;
      refs.confirmText.textContent = text;
      refs.confirmOk.textContent = okLabel;

      const finish = (result) => {
        refs.confirmOk.removeEventListener('click', onOk);
        refs.confirmCancel.removeEventListener('click', onCancel);
        refs.confirmDialog.removeEventListener('cancel', onDialogCancel);
        if (refs.confirmDialog.open) refs.confirmDialog.close();
        resolve(result);
      };
      const onOk = () => finish(true);
      const onCancel = () => finish(false);
      const onDialogCancel = (event) => {
        event.preventDefault();
        finish(false);
      };

      refs.confirmOk.addEventListener('click', onOk);
      refs.confirmCancel.addEventListener('click', onCancel);
      refs.confirmDialog.addEventListener('cancel', onDialogCancel);
      if (!refs.confirmDialog.open) refs.confirmDialog.showModal();
      refs.confirmCancel.focus();
    });
  }

  /* ----------------------------- export result sheet (native Android) ----------------------------- */

  function cleanupExportResult() {
    if (state.resultObjectUrl) {
      URL.revokeObjectURL(state.resultObjectUrl);
      state.resultObjectUrl = '';
    }
    state.exportResult = null;
    refs.exportResultPreview.replaceChildren();
  }

  /**
   * Show the native "export ready" sheet with Save to Photos / Copy / Share /
   * Snapchat actions.
   * @param {{blob: Blob, filename: string, format: 'gif'|'video'|'png'}} result
   */
  async function openExportResult({ blob, filename, format }) {
    const mimeType = mimeForBlob(blob, filename);
    state.exportResult = { blob, filename, mimeType };
    if (state.resultObjectUrl) URL.revokeObjectURL(state.resultObjectUrl);
    state.resultObjectUrl = URL.createObjectURL(blob);

    refs.exportResultPreview.replaceChildren();
    if (mimeType.startsWith('video/')) {
      const video = document.createElement('video');
      video.src = state.resultObjectUrl;
      video.className = 'export-result-media';
      video.controls = true;
      video.loop = true;
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      refs.exportResultPreview.appendChild(video);
    } else {
      const image = document.createElement('img');
      image.src = state.resultObjectUrl;
      image.alt = 'Preview of the exported drawing';
      image.className = 'export-result-media';
      refs.exportResultPreview.appendChild(image);
    }

    const label = format === 'video' ? 'video' : format.toUpperCase();
    refs.exportResultTitle.textContent = `Your ${label} is ready`;
    refs.exportResultMeta.textContent = `${filename} · ${formatBytes(blob.size)}`;
    refs.resultSave.classList.remove('is-hidden');
    refs.resultCopy.classList.remove('is-hidden');
    refs.resultShare.classList.remove('is-hidden');
    refs.resultSnapchat.classList.add('is-hidden');
    try {
      const targets = await app.getShareTargets();
      if (targets && targets.apps && targets.apps['com.snapchat.android']) {
        refs.resultSnapchat.classList.remove('is-hidden');
      }
    } catch {
      /* Snapchat button stays hidden when targets cannot be queried */
    }
    if (!refs.exportResultDialog.open) refs.exportResultDialog.showModal();
    refs.resultSave.focus();
  }

  function closeExportResult() {
    if (refs.exportResultDialog.open) refs.exportResultDialog.close();
  }

  /**
   * @param {(result: {blob: Blob, filename: string, mimeType: string}) => Promise<void>} handler
   */
  async function withExportResult(handler) {
    const current = state.exportResult;
    if (!current) return;
    try {
      await handler(current);
    } catch (error) {
      toast(`Could not deliver the file — ${error instanceof Error ? error.message : error}`, {
        error: true,
        duration: 5200,
      });
    }
  }

  refs.resultClose.addEventListener('click', closeExportResult);
  refs.resultDone.addEventListener('click', closeExportResult);
  refs.exportResultDialog.addEventListener('click', (event) => {
    if (event.target === refs.exportResultDialog) closeExportResult();
  });
  refs.exportResultDialog.addEventListener('close', () => {
    cleanupExportResult();
  });
  refs.resultSave.addEventListener('click', () =>
    withExportResult(async ({ blob, filename }) => {
      const result = await app.saveExportToGallery(blob, filename);
      if (result.saved) toast(`Saved to ${result.location || 'your gallery'}`);
      else toast('Could not save to your gallery', { error: true, duration: 5200 });
    }),
  );
  refs.resultCopy.addEventListener('click', () =>
    withExportResult(async ({ blob, filename }) => {
      const result = await app.copyExport(blob, filename);
      toast(result.copied ? 'Copied — paste it into a chat' : 'Could not copy the file', {
        error: !result.copied,
      });
    }),
  );
  refs.resultShare.addEventListener('click', () =>
    withExportResult(async ({ blob, filename }) => {
      closeExportResult();
      const result = await app.shareExport(blob, filename);
      if (result.started) setStatus('Share sheet opened');
    }),
  );
  refs.resultSnapchat.addEventListener('click', () =>
    withExportResult(async ({ blob, filename }) => {
      closeExportResult();
      const direct = await app.shareExport(blob, filename, 'com.snapchat.android');
      if (direct.started) {
        setStatus('Opening Snapchat…');
        return;
      }
      const fallback = await app.shareExport(blob, filename);
      if (fallback.started) {
        setStatus('Share sheet opened');
        toast('Could not open Snapchat directly — choose an app from the share sheet');
      } else {
        toast('Could not open the share sheet', { error: true });
      }
    }),
  );

  /* ----------------------------- export UI ----------------------------- */

  /**
   * @param {'gif'|'video'|'png'} format
   * @returns {Array<ExportFormatField>}
   */
  function formatFields(format) {
    const width = app.project.width;
    const height = app.project.height;
    const scaleChoices = [1, 2, 3].map((scale) => ({
      value: scale,
      label: `${scale}× · ${width * scale}×${height * scale}px`,
    }));

    if (format === 'gif') {
      return [
        {
          key: 'fps',
          label: 'Frame rate',
          choices: [10, 12, 15, 20].map((fps) => ({ value: fps, label: `${fps} fps` })),
        },
        {
          key: 'duration',
          label: 'Loop length',
          choices: [1, 2, 3, 4].map((duration) => ({
            value: duration,
            label: `${duration} second${duration === 1 ? '' : 's'}`,
          })),
        },
        { key: 'scale', label: 'Output size', choices: scaleChoices },
        {
          key: 'maxColors',
          label: 'Colors',
          choices: [32, 64, 128, 256].map((colors) => ({
            value: colors,
            label: `${colors} colors`,
          })),
        },
      ];
    }
    if (format === 'video') {
      return [
        {
          key: 'fps',
          label: 'Frame rate',
          choices: [24, 30, 60].map((fps) => ({ value: fps, label: `${fps} fps` })),
        },
        {
          key: 'duration',
          label: 'Duration',
          choices: [2, 3, 4].map((duration) => ({ value: duration, label: `${duration} seconds` })),
        },
        { key: 'scale', label: 'Output size', choices: scaleChoices },
      ];
    }
    return [{ key: 'scale', label: 'Output size', choices: scaleChoices }];
  }

  function renderExportOptions() {
    const format = state.exportFormat;
    const options = state.exportOptions[format];
    refs.exportOptions.replaceChildren();
    for (const field of formatFields(format)) {
      const row = document.createElement('label');
      row.className = 'option-row';
      const text = document.createElement('span');
      text.textContent = field.label;
      const select = document.createElement('select');
      select.className = 'select';
      select.dataset.exportOption = field.key;
      select.setAttribute('aria-label', field.label);
      for (const choice of field.choices) {
        const option = document.createElement('option');
        option.value = String(choice.value);
        option.textContent = choice.label;
        select.appendChild(option);
      }
      const current = options[field.key];
      select.value = String(current);
      if (select.value !== String(current) && field.choices[0]) {
        options[field.key] = field.choices[0].value;
        select.value = String(field.choices[0].value);
      }
      select.addEventListener('change', () => {
        options[field.key] = Number(select.value);
        updateExportNote();
      });
      row.append(text, select);
      refs.exportOptions.appendChild(row);
    }
    refs.exportRun.textContent = state.exportFormat === 'gif'
      ? 'Export GIF'
      : state.exportFormat === 'video'
        ? 'Export video'
        : 'Export PNG';
    updateExportNote();
  }

  function updateExportNote() {
    const project = app.project;
    const format = state.exportFormat;
    const options = state.exportOptions[format];
    if (format === 'gif') {
      const scale = options.scale || 1;
      const frames = Math.max(1, Math.round(options.fps * options.duration));
      refs.exportNote.textContent = `${frames} frames · ${project.width * scale}×${
        project.height * scale
      } px · loops forever`;
    } else if (format === 'video') {
      const scale = options.scale || 1;
      const label = state.videoInfo?.label ?? 'video';
      refs.exportNote.textContent = `${options.duration}s of ${label} · ${project.width * scale}×${
        project.height * scale
      } px · recorded in real time`;
    } else {
      const scale = options.scale || 1;
      refs.exportNote.textContent = `Still frame at the current wiggle moment · ${
        project.width * scale
      }×${project.height * scale} px`;
    }
    if (format === 'video' && state.videoInfo && !state.videoInfo.supported) {
      refs.exportNote.textContent =
        'Video recording is not supported in this browser — GIF and PNG still work.';
    }
  }

  /** @param {'gif'|'video'|'png'} format */
  function selectFormat(format) {
    if (format === 'video' && state.videoInfo && !state.videoInfo.supported) return;
    state.exportFormat = format;
    for (const tab of refs.exportTabs) {
      const active = tab.dataset.format === format;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    }
    renderExportOptions();
  }

  async function refreshVideoAvailability() {
    if (state.videoInfo !== null) return;
    try {
      state.videoInfo = await app.getVideoInfo();
    } catch {
      state.videoInfo = { supported: false, mimeType: null, label: 'video' };
    }
    const videoTab = refs.exportTabs.find((tab) => tab.dataset.format === 'video');
    if (videoTab && !state.videoInfo.supported) {
      videoTab.disabled = true;
      videoTab.title = 'Video recording is not supported in this browser';
      if (state.exportFormat === 'video') selectFormat('gif');
    }
  }

  async function openExportDialog() {
    await refreshVideoAvailability();
    selectFormat(state.exportFormat);
    hideProgress();
    if (!refs.exportDialog.open) refs.exportDialog.showModal();
    refs.exportRun.focus();
  }

  /**
   * @param {boolean} [force] close even while exporting (used after success)
   */
  function closeExportDialog(force = false) {
    if (state.exporting && !force) {
      state.abortController?.abort();
    }
    hideProgress();
    if (refs.exportDialog.open) refs.exportDialog.close();
  }

  /**
   * @param {number} fraction 0..1
   * @param {string} [label]
   */
  function setProgress(fraction, label) {
    refs.exportProgress.hidden = false;
    refs.exportProgressBar.style.width = `${Math.round(clamp(fraction, 0, 1) * 100)}%`;
    if (label) refs.exportProgressLabel.textContent = label;
  }

  function hideProgress() {
    refs.exportProgress.hidden = true;
    refs.exportProgressBar.style.width = '0%';
  }

  /**
   * @param {boolean} busy
   */
  function setExportBusy(busy) {
    state.exporting = busy;
    refs.exportRun.disabled = busy;
    refs.exportClose.disabled = busy;
    refs.exportCancel.textContent = busy ? 'Stop' : 'Cancel';
    for (const tab of refs.exportTabs) {
      tab.disabled = busy || (tab.dataset.format === 'video' && !state.videoInfo?.supported);
    }
    for (const select of refs.exportOptions.querySelectorAll('select')) {
      select.disabled = busy;
    }
    if (!busy) {
      renderExportOptions();
    }
  }

  async function runExport() {
    if (state.exporting) return;
    const format = state.exportFormat;
    const options = { ...state.exportOptions[format] };
    state.abortController = new AbortController();
    const controller = state.abortController;
    setExportBusy(true);
    setProgress(0, format === 'png' ? 'Rendering PNG…' : 'Rendering frames…');
    try {
      let blob;
      let filename;
      if (format === 'gif') {
        blob = await app.createGifBlob(options, {
          signal: controller.signal,
          onProgress: (progress) => {
            const percent = Math.round(clamp(progress, 0, 1) * 100);
            setProgress(progress, `Encoding GIF… ${percent}%`);
          },
        });
        filename = await app.buildExportFilename('gif');
      } else if (format === 'video') {
        if (!state.videoInfo?.supported) throw new Error('Video recording is not supported');
        const result = await app.createVideoBlob(options, {
          signal: controller.signal,
          onProgress: (progress) => {
            const percent = Math.round(clamp(progress, 0, 1) * 100);
            setProgress(progress, `Recording ${state.videoInfo?.label ?? 'video'}… ${percent}%`);
          },
        });
        blob = result.blob;
        filename = await app.buildExportFilename('video', result.extension);
      } else {
        blob = await app.createPngBlob(options);
        filename = await app.buildExportFilename('png');
      }
      if (controller.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      setProgress(1, 'Saving…');
      closeExportDialog(true);
      if (app.isNative()) {
        await openExportResult({ blob, filename, format });
        setStatus('Export ready');
      } else {
        await app.deliverExport(blob, filename);
        toast(`${format.toUpperCase()} saved — ${formatBytes(blob.size)}`);
        setStatus('Export complete');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        toast('Export cancelled');
        setStatus('Export cancelled');
      } else {
        const message = error instanceof Error ? error.message : String(error);
        toast(`Export failed — ${message}`, { error: true, duration: 6000 });
        setStatus('Export failed');
      }
      hideProgress();
    } finally {
      state.abortController = null;
      setExportBusy(false);
    }
  }

  /* ----------------------------- finish init ----------------------------- */

  // Reflect the theme chosen by the inline pre-paint script (or the system).
  setTheme(getTheme(), { persist: false });
  syncThemeButton();

  if (refs.app) refs.app.setAttribute('aria-busy', 'false');

  return {
    sync,
    fitCanvas,
    setStatus,
    toast,
    hideHint,
    showBrushCursor,
    hideBrushCursor,
    updateBrushPreviews,
    confirm,
    openExportDialog,
    closeExportDialog,
    getTheme,
    setTheme,
    toggleTheme,
  };
}
