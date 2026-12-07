/**
 * JigglePaint app bootstrap.
 *
 * Owns application state (project + selected tool/color/brush), the animation
 * loop, undo/redo, autosave, export orchestration and the `window.__jiggle`
 * test hooks used by the automated browser tests.
 */
import { createProject, newStrokeId, usedColors } from './engine/project.js';
import { BRUSHES, DEFAULT_BRUSH_ID, getBrush, isBrushId } from './engine/brushes.js';
import { PALETTE, normalizeHex } from './engine/color.js';
import { Renderer } from './engine/renderer.js';
import { History } from './engine/history.js';
import { simplifyPath } from './engine/geometry.js';
import { randomSeed } from './engine/noise.js';
import { PointerPaintInput } from './input.js';
import { initUI } from './ui.js';
import {
  downloadBlob,
  downloadProject,
  loadAutosave,
  readProjectFile,
  saveAutosave,
} from './storage.js';
import {
  copyExportNative,
  deliverExportNative,
  getNativeShareTargets,
  initNative,
  isNativeApp,
  saveExportToGalleryNative,
  shareExportNative,
} from './native.js';

const APP_VERSION = '0.4.0';
const SAVE_DEBOUNCE_MS = 450;
const DEFAULT_GIF = Object.freeze({ fps: 12, duration: 2, scale: 2, maxColors: 128 });
const DEFAULT_VIDEO = Object.freeze({ fps: 30, duration: 2, scale: 2 });
const DEFAULT_PNG = Object.freeze({ scale: 2 });

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampInt(value, min, max, fallback) {
  return Math.round(clampNumber(value, min, max, fallback));
}

/**
 * @param {number} dateMs
 * @returns {string} `YYYYMMDD-HHMMSS` in local time
 */
function timestampStamp(dateMs) {
  const d = new Date(dateMs);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

/** @param {unknown} value */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

class JiggleApp {
  constructor() {
    this.version = APP_VERSION;
    /** @type {import('./engine/project.js').Project} */
    this.project = loadAutosave() || createProject();
    /** @type {{color: string, tool: 'brush'|'eraser', brush: string, sizes: Record<string, number>, size: number}} */
    this.state = {
      color: '#1f1d2b',
      tool: 'brush',
      brush: DEFAULT_BRUSH_ID,
      sizes: Object.fromEntries(BRUSHES.map((brush) => [brush.id, brush.defaultSize])),
      size: getBrush(DEFAULT_BRUSH_ID).defaultSize,
    };

    this.history = new History(80);
    this.clock = 0;
    this.lastTimestamp = null;
    this.dirty = true;
    this.exporting = false;
    this.liveStroke = null;
    this._saveTimer = 0;
    this._exportersPromise = null;
    this._frameTimes = [];
    this._lastSavedAt = 0;

    const canvas = document.getElementById('paint-canvas');
    if (!canvas) throw new Error('Canvas element #paint-canvas is missing from the page.');
    /** @type {HTMLCanvasElement} */
    this.canvas = canvas;
    this.renderer = new Renderer(canvas, this.project);

    this.ui = initUI(this);
    this.input = new PointerPaintInput(canvas, {
      onBegin: (point) => this.beginStroke(point),
      onPoint: (point) => this.extendStroke(point),
      onEnd: () => this.endStroke(),
      onHover: (point) => this.ui.showBrushCursor(point, this.currentBrushSize()),
    });

    this.exportFrame = (time, ctx) => {
      this.renderer.renderInto(ctx, time * this.project.settings.speed);
    };

    this.history.reset(this.project);
    this.bindLifecycle();
    this.ui.sync();
    this.ui.updateBrushPreviews(this.state.color);
    this.ui.fitCanvas();
    this.startLoop();
    this.exposeTestHooks();
    this.registerServiceWorker();
    initNative().catch(() => {
      /* native chrome is optional; never block boot on it */
    });

    // Fit again after fonts/layout settle.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => this.ui.fitCanvas()).catch(() => {});
    }
    requestAnimationFrame(() => this.ui.fitCanvas());
  }

  /* ----------------------------- state ----------------------------- */

  /** @returns {number} effective brush size in logical px */
  currentBrushSize() {
    return this.state.size;
  }

  /** @returns {string} */
  currentColor() {
    return this.state.tool === 'eraser' ? '#1f1d2b' : this.state.color;
  }

  /**
   * @param {string} hex
   */
  setColor(hex) {
    const color = normalizeHex(hex, this.state.color);
    this.state.color = color;
    if (this.state.tool === 'eraser') {
      this.state.tool = 'brush';
    }
    this.ui.sync();
    this.ui.updateBrushPreviews(color);
  }

  /**
   * @param {string} brushId
   */
  setBrush(brushId) {
    if (!isBrushId(brushId)) return;
    this.state.brush = brushId;
    const brush = getBrush(brushId);
    this.state.size = this.state.sizes[brushId] || brush.defaultSize;
    this.ui.sync();
  }

  /**
   * @param {number} size logical px
   */
  setBrushSize(size) {
    const next = clampInt(size, 1, 24, this.state.size);
    this.state.size = next;
    this.state.sizes[this.state.brush] = next;
    this.ui.sync();
  }

  /**
   * @param {'brush'|'eraser'} tool
   */
  setTool(tool) {
    if (tool !== 'brush' && tool !== 'eraser') return;
    this.state.tool = tool;
    this.ui.sync();
  }

  /**
   * @param {boolean} playing
   */
  setPlaying(playing) {
    this.project.settings.playing = Boolean(playing);
    this.lastTimestamp = null;
    this.dirty = true;
    this.ui.sync();
    this.autoSaveSoon();
    this.ui.setStatus(playing ? 'Animation playing' : 'Animation paused');
  }

  togglePlaying() {
    this.setPlaying(!this.project.settings.playing);
  }

  /** @returns {'light'|'dark'} */
  getTheme() {
    return this.ui && typeof this.ui.getTheme === 'function' ? this.ui.getTheme() : 'light';
  }

  /**
   * @param {'light'|'dark'} theme
   * @param {{persist?: boolean, announce?: boolean}} [options]
   */
  setTheme(theme, options = {}) {
    this.ui.setTheme(theme, options);
    if (options.announce !== false) {
      this.ui.setStatus(theme === 'dark' ? 'Dark mode on' : 'Light mode on');
    }
  }

  toggleTheme() {
    this.ui.toggleTheme();
  }

  /** @param {number} mult */
  setWiggle(mult) {
    this.project.settings.wiggle = clampNumber(mult, 0.2, 2, 1);
    this.dirty = true;
    this.autoSaveSoon();
  }

  /** @param {number} mult */
  setSpeed(mult) {
    this.project.settings.speed = clampNumber(mult, 0.25, 2.5, 1);
    this.lastTimestamp = null;
    this.autoSaveSoon();
  }

  /** @param {string} hex */
  setBg(hex) {
    const bg = normalizeHex(hex, this.project.bg);
    if (bg === this.project.bg) return;
    this.project.bg = bg;
    this.history.record(this.project);
    this.dirty = true;
    this.autoSaveSoon();
    this.ui.sync();
    this.ui.setStatus('Background updated');
  }

  /* ----------------------------- drawing ----------------------------- */

  /** @param {[number, number]} point */
  beginStroke(point) {
    if (this.exporting) return;
    const erase = this.state.tool === 'eraser';
    /** @type {import('./engine/project.js').Stroke} */
    const stroke = {
      id: newStrokeId(),
      brush: this.state.brush,
      color: erase ? '#1f1d2b' : this.state.color,
      size: this.state.size,
      seed: randomSeed(),
      erase,
      points: [point],
    };
    this.liveStroke = stroke;
    this.project.strokes.push(stroke);
    this.dirty = true;
    this.ui.hideHint();
  }

  /** @param {[number, number]} point */
  extendStroke(point) {
    if (!this.liveStroke) return;
    const points = this.liveStroke.points;
    const last = points[points.length - 1];
    if (last && last[0] === point[0] && last[1] === point[1]) return;
    points.push(point);
    this.dirty = true;
  }

  endStroke() {
    const stroke = this.liveStroke;
    this.liveStroke = null;
    if (!stroke) return;
    if (stroke.points.length > 2) {
      stroke.points = simplifyPath(stroke.points, 0.55);
    }
    this.history.record(this.project);
    this.dirty = true;
    this.autoSaveSoon();
    this.ui.sync();
    this.ui.setStatus('Autosaved locally');
  }

  /**
   * Deterministic stroke insertion used by the automated tests.
   * @param {object} options
   * @param {Array<[number, number]>} options.points
   * @param {string} [options.color]
   * @param {string} [options.brush]
   * @param {number} [options.size]
   * @param {boolean} [options.erase]
   * @returns {import('./engine/project.js').Stroke}
   */
  addTestStroke({ points, color, brush, size, erase = false } = {}) {
    if (!Array.isArray(points) || points.length === 0) {
      throw new Error('addTestStroke requires a non-empty points array');
    }
    const brushDef = getBrush(brush || this.state.brush);
    const normalized = points
      .map((point) => [Number(point[0]), Number(point[1])])
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (normalized.length === 0) throw new Error('addTestStroke points must be finite numbers');
    const isErase = Boolean(erase);
    /** @type {import('./engine/project.js').Stroke} */
    const stroke = {
      id: newStrokeId(),
      brush: brushDef.id,
      color: isErase ? '#1f1d2b' : normalizeHex(color, this.state.color),
      size: clampInt(size, 1, 48, brushDef.defaultSize),
      seed: randomSeed(),
      erase: isErase,
      points: normalized,
    };
    this.project.strokes.push(stroke);
    this.history.record(this.project);
    this.dirty = true;
    this.autoSaveSoon();
    this.ui.hideHint();
    this.ui.sync();
    return structuredClone(stroke);
  }

  /* ----------------------------- undo / redo ----------------------------- */

  /** @returns {boolean} */
  canUndo() {
    return this.history.canUndo();
  }

  /** @returns {boolean} */
  canRedo() {
    return this.history.canRedo();
  }

  undo() {
    if (this.input.isDrawing) return;
    const snapshot = this.history.undo();
    if (!snapshot) return;
    this.applySnapshot(snapshot);
    this.ui.setStatus('Undid a step');
  }

  redo() {
    if (this.input.isDrawing) return;
    const snapshot = this.history.redo();
    if (!snapshot) return;
    this.applySnapshot(snapshot);
    this.ui.setStatus('Redid a step');
  }

  /** @param {{width: number, height: number, bg: string, strokes: import('./engine/project.js').Stroke[]}} snapshot */
  applySnapshot(snapshot) {
    const sizeChanged =
      this.project.width !== snapshot.width || this.project.height !== snapshot.height;
    this.project.width = snapshot.width;
    this.project.height = snapshot.height;
    this.project.bg = snapshot.bg;
    this.project.strokes = structuredClone(snapshot.strokes);
    if (sizeChanged) {
      this.renderer.setProject(this.project);
      this.ui.fitCanvas();
    }
    this.dirty = true;
    this.lastTimestamp = null;
    this.autoSaveSoon();
    this.ui.sync();
  }

  /* ----------------------------- canvas actions ----------------------------- */

  async requestClear() {
    if (this.input.isDrawing || this.exporting) return;
    const confirmed = await this.ui.confirm({
      title: 'Clear canvas?',
      text: 'This removes every stroke. You can undo it afterwards.',
      okLabel: 'Clear canvas',
    });
    if (confirmed) this.clearCanvas();
  }

  clearCanvas() {
    if (this.project.strokes.length === 0) {
      this.ui.setStatus('Canvas is already empty');
      return;
    }
    this.project.strokes = [];
    this.history.record(this.project);
    this.dirty = true;
    this.autoSaveSoon();
    this.ui.sync();
    this.ui.setStatus('Canvas cleared');
  }

  /**
   * @param {number} width
   * @param {number} height
   */
  async requestCanvasSize(width, height) {
    if (this.input.isDrawing || this.exporting) return;
    if (width === this.project.width && height === this.project.height) return;
    const confirmed = await this.ui.confirm({
      title: 'Start a new canvas?',
      text: `Changing the canvas size to ${width}×${height} clears your current drawing.`,
      okLabel: 'New canvas',
    });
    if (confirmed) this.setCanvasSize(width, height);
  }

  /**
   * @param {number} width
   * @param {number} height
   */
  setCanvasSize(width, height) {
    this.project.width = clampInt(width, 64, 1024, 320);
    this.project.height = clampInt(height, 64, 1024, 320);
    this.project.strokes = [];
    this.renderer.setProject(this.project);
    this.history.reset(this.project);
    this.clock = 0;
    this.dirty = true;
    this.lastTimestamp = null;
    this.autoSaveSoon();
    this.ui.sync();
    this.ui.fitCanvas();
    this.ui.setStatus(`New canvas · ${this.project.width}×${this.project.height}`);
  }

  /* ----------------------------- project files ----------------------------- */

  async saveProjectFile() {
    const filename = (await this.buildExportFilename('project')).replace(
      /\.gif$|\.png$|\.webm$|\.mp4$/i,
      '',
    );
    const safeName = filename.endsWith('.json') ? filename : `${filename}.json`;
    downloadProject(this.project, safeName);
    this.ui.toast('Project file saved');
    this.ui.setStatus('Project saved');
  }

  /** @param {File} file */
  async loadProjectFile(file) {
    try {
      const project = await readProjectFile(file);
      this.applyProject(project);
      this.ui.toast('Project loaded');
      this.ui.setStatus('Project loaded');
    } catch (error) {
      this.ui.toast(`Could not load that file — ${error.message}`, {
        error: true,
        duration: 5200,
      });
    }
  }

  /** @param {import('./engine/project.js').Project} project */
  applyProject(project) {
    this.project = project;
    this.renderer.setProject(project);
    this.history.reset(project);
    this.clock = 0;
    this.dirty = true;
    this.lastTimestamp = null;
    this.flushSave();
    this.ui.sync();
    this.ui.updateBrushPreviews(this.state.color);
    this.ui.fitCanvas();
  }

  /* ----------------------------- exports ----------------------------- */

  /**
   * Load the exporter modules lazily so the app still boots even if an export
   * bundle is missing.
   * @returns {Promise<{exportGif: Function, exportVideo: Function, getSupportedVideoMimeType: Function, exportPng: Function, exportFileName: Function}>}
   */
  async loadExporters() {
    if (!this._exportersPromise) {
      this._exportersPromise = (async () => {
        const [gifModule, videoModule, pngModule, filenameModule] = await Promise.all([
          import('./export/gif.js'),
          import('./export/video.js'),
          import('./export/png.js'),
          import('./export/filename.js'),
        ]);
        if (typeof gifModule.exportGif !== 'function') {
          throw new Error('GIF exporter did not load');
        }
        if (typeof videoModule.exportVideo !== 'function') {
          throw new Error('Video exporter did not load');
        }
        if (typeof pngModule.exportPng !== 'function') {
          throw new Error('PNG exporter did not load');
        }
        return {
          exportGif: gifModule.exportGif,
          exportVideo: videoModule.exportVideo,
          getSupportedVideoMimeType: videoModule.getSupportedVideoMimeType,
          exportPng: pngModule.exportPng,
          exportFileName:
            typeof filenameModule.exportFileName === 'function'
              ? filenameModule.exportFileName
              : null,
        };
      })();
    }
    return this._exportersPromise;
  }

  /**
   * @returns {Promise<{gif: boolean, png: boolean, project: boolean, video: {supported: boolean, mimeType: string|null, label: string}}>}
   */
  async getExportSupport() {
    try {
      const exporters = await this.loadExporters();
      const mimeType = exporters.getSupportedVideoMimeType();
      return {
        gif: true,
        png: true,
        project: true,
        video: {
          supported: Boolean(mimeType),
          mimeType: mimeType || null,
          label: mimeType ? (mimeType.includes('mp4') ? 'MP4' : 'WebM') : 'unsupported',
        },
      };
    } catch {
      return {
        gif: false,
        png: false,
        project: true,
        video: { supported: false, mimeType: null, label: 'unsupported' },
      };
    }
  }

  /** @returns {Promise<{supported: boolean, mimeType: string|null, label: string}>} */
  async getVideoInfo() {
    const support = await this.getExportSupport();
    return support.video;
  }

  /**
   * @param {string} kind
   * @param {string} [extension] force an extension (e.g. webm/mp4 for video)
   * @returns {Promise<string>}
   */
  async buildExportFilename(kind, extension) {
    let name = '';
    try {
      const exporters = await this.loadExporters();
      if (exporters.exportFileName) name = exporters.exportFileName(kind);
    } catch {
      /* fall through to local filename */
    }
    const fallbackExtension =
      kind === 'project' ? 'json' : kind === 'video' ? extension || 'webm' : kind;
    if (!name || typeof name !== 'string') {
      name = `jigglepaint-${kind}-${timestampStamp(Date.now())}.${fallbackExtension}`;
    }
    if (extension) {
      name = name.replace(/\.[a-z0-9]+$/i, `.${extension}`);
    }
    if (kind === 'project') {
      name = `${name.replace(/\.[a-z0-9]+$/i, '')}.jigglepaint.json`;
    } else if (!/\.[a-z0-9]+$/i.test(name)) {
      name = `${name}.${fallbackExtension}`;
    }
    return name;
  }

  /**
   * @param {object} [options]
   * @param {(progress: number) => void} [hooks]
   * @returns {Promise<Blob>}
   */
  async createGifBlob(options = {}, hooks = {}) {
    const exporters = await this.loadExporters();
    return exporters.exportGif({
      renderFrame: this.exportFrame,
      width: this.project.width,
      height: this.project.height,
      fps: clampInt(options.fps, 2, 30, DEFAULT_GIF.fps),
      duration: clampNumber(options.duration, 0.5, 10, DEFAULT_GIF.duration),
      scale: clampInt(options.scale, 1, 4, DEFAULT_GIF.scale),
      maxColors: clampInt(options.maxColors, 2, 256, DEFAULT_GIF.maxColors),
      onProgress: typeof hooks.onProgress === 'function' ? hooks.onProgress : undefined,
      signal: hooks.signal,
    });
  }

  /**
   * @param {object} [options]
   * @param {{onProgress?: Function, signal?: AbortSignal}} [hooks]
   * @returns {Promise<{blob: Blob, mimeType: string, extension: string}>}
   */
  async createVideoBlob(options = {}, hooks = {}) {
    const exporters = await this.loadExporters();
    return exporters.exportVideo({
      renderFrame: this.exportFrame,
      width: this.project.width,
      height: this.project.height,
      fps: clampInt(options.fps, 10, 60, DEFAULT_VIDEO.fps),
      duration: clampNumber(options.duration, 0.5, 10, DEFAULT_VIDEO.duration),
      scale: clampInt(options.scale, 1, 4, DEFAULT_VIDEO.scale),
      onProgress: typeof hooks.onProgress === 'function' ? hooks.onProgress : undefined,
      signal: hooks.signal,
    });
  }

  /**
   * @param {object} [options]
   * @returns {Promise<Blob>}
   */
  async createPngBlob(options = {}) {
    const exporters = await this.loadExporters();
    return exporters.exportPng({
      renderFrame: this.exportFrame,
      width: this.project.width,
      height: this.project.height,
      scale: clampInt(options.scale, 1, 4, DEFAULT_PNG.scale),
      time: Number.isFinite(options.time) ? options.time : this.clock,
    });
  }

  /**
   * @param {Blob} blob
   * @param {string} filename
   */
  downloadArtwork(blob, filename) {
    downloadBlob(blob, filename);
  }

  /**
   * Deliver an export to the user: native Android share sheet when running in
   * the Capacitor shell, otherwise a normal browser download.
   * @param {Blob} blob
   * @param {string} filename
   * @returns {Promise<{native: boolean, shared: boolean}>}
   */
  async deliverExport(blob, filename) {
    if (isNativeApp()) {
      const result = await deliverExportNative(blob, filename);
      if (result.delivered) {
        return { native: true, shared: result.method === 'share' };
      }
    }
    downloadBlob(blob, filename);
    return { native: false, shared: false };
  }

  /** @returns {boolean} true when running inside the Android app */
  isNative() {
    return isNativeApp();
  }

  /**
   * Save an export to the device gallery (Android only).
   * @param {Blob} blob
   * @param {string} filename
   * @returns {Promise<{saved: boolean, uri?: string, location?: string}>}
   */
  async saveExportToGallery(blob, filename) {
    if (!isNativeApp()) return { saved: false };
    return saveExportToGalleryNative(blob, filename);
  }

  /**
   * Share an export through the Android share sheet, or directly to an app.
   * On the web this falls back to a normal download.
   * @param {Blob} blob
   * @param {string} filename
   * @param {string|null} [packageName]
   * @returns {Promise<{started?: boolean, web?: boolean, reason?: string}>}
   */
  async shareExport(blob, filename, packageName = null) {
    if (!isNativeApp()) {
      downloadBlob(blob, filename);
      return { web: true };
    }
    return shareExportNative(blob, filename, packageName);
  }

  /**
   * Copy an export to the Android clipboard (Android only).
   * @param {Blob} blob
   * @param {string} filename
   * @returns {Promise<{copied: boolean}>}
   */
  async copyExport(blob, filename) {
    if (!isNativeApp()) return { copied: false };
    return copyExportNative(blob, filename);
  }

  /**
   * Which share-target apps are installed on the device (Android only).
   * @returns {Promise<{apps: Record<string, boolean>}>}
   */
  async getShareTargets() {
    if (!isNativeApp()) return { apps: {} };
    return getNativeShareTargets();
  }

  /* ----------------------------- persistence ----------------------------- */

  autoSaveSoon() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.flushSave(), SAVE_DEBOUNCE_MS);
  }

  flushSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = 0;
    if (saveAutosave(this.project)) {
      this._lastSavedAt = Date.now();
    }
  }

  /* ----------------------------- loop ----------------------------- */

  startLoop() {
    if (this.raf) return;
    this.lastTimestamp = null;
    const tick = (timestamp) => {
      const now = timestamp / 1000;
      const dt = this.lastTimestamp === null ? 0 : Math.min(0.1, now - this.lastTimestamp);
      this.lastTimestamp = now;
      const playing = this.project.settings.playing;
      if (playing && dt > 0) {
        this.clock += dt * this.project.settings.speed;
        this.recordFrameTime(dt);
        this.renderer.render(this.clock);
        this.dirty = false;
      } else if (this.dirty) {
        this.renderer.render(this.clock);
        this.dirty = false;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** @param {number} dt seconds */
  recordFrameTime(dt) {
    this._frameTimes.push(dt);
    if (this._frameTimes.length > 120) this._frameTimes.shift();
  }

  /** @returns {{fps: number, samples: number}} */
  getPerf() {
    const samples = this._frameTimes.length;
    if (samples === 0) return { fps: 0, samples: 0 };
    const total = this._frameTimes.reduce((sum, value) => sum + value, 0);
    return { fps: total > 0 ? samples / total : 0, samples };
  }

  /* ----------------------------- lifecycle ----------------------------- */

  bindLifecycle() {
    window.addEventListener('pagehide', () => this.flushSave());
    window.addEventListener('beforeunload', () => this.flushSave());
    document.addEventListener('visibilitychange', () => {
      this.lastTimestamp = null;
      if (document.visibilityState === 'hidden') this.flushSave();
    });
  }

  registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (isNativeApp()) return; // the native bundle is already fully offline
    const { protocol, hostname } = window.location;
    const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
    if (protocol !== 'https:' && !isLocal) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {
        /* offline support is best-effort */
      });
    });
  }

  /* ----------------------------- test hooks ----------------------------- */

  exposeTestHooks() {
    const app = this;
    /** @type {Record<string, unknown>} */
    const hooks = {
      ready: true,
      version: APP_VERSION,
      isNative: () => isNativeApp(),
      getProject: () => structuredClone(app.project),
      getState: () => ({
        strokeCount: app.project.strokes.length,
        colorsUsed: usedColors(app.project),
        brushId: app.state.brush,
        tool: app.state.tool,
        color: app.state.color,
        size: app.state.size,
        playing: app.project.settings.playing,
        wiggle: app.project.settings.wiggle,
        speed: app.project.settings.speed,
        palette: [...PALETTE],
        canvasWidth: app.project.width,
        canvasHeight: app.project.height,
        exporting: app.exporting,
      }),
      getCanvasInfo: () => ({
        width: app.project.width,
        height: app.project.height,
        cssWidth: app.canvas.clientWidth,
        cssHeight: app.canvas.clientHeight,
        top: app.canvas.getBoundingClientRect().top,
        left: app.canvas.getBoundingClientRect().left,
      }),
      getPerf: () => app.getPerf(),
      setColor: (hex) => app.setColor(hex),
      setBrush: (id) => app.setBrush(id),
      setBrushSize: (size) => app.setBrushSize(size),
      setTool: (tool) => app.setTool(tool),
      setPlaying: (playing) => app.setPlaying(playing),
      setWiggle: (value) => app.setWiggle(value),
      setSpeed: (value) => app.setSpeed(value),
      getTheme: () => app.getTheme(),
      setTheme: (theme, options) => app.setTheme(theme, options),
      toggleTheme: () => app.toggleTheme(),
      addTestStroke: (options) => app.addTestStroke(options),
      clear: () => app.clearCanvas(),
      undo: () => app.undo(),
      redo: () => app.redo(),
      whenIdle: () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
        }),
      getExportSupport: () => app.getExportSupport(),
      exportGif: (options = {}, hooksIn = {}) => app.createGifBlob(options, hooksIn),
      exportVideo: (options = {}, hooksIn = {}) => app.createVideoBlob(options, hooksIn),
      exportPng: (options = {}) => app.createPngBlob(options),
      buildExportFilename: (kind, extension) => app.buildExportFilename(kind, extension),
    };
    window.__jiggle = hooks;
    document.documentElement.dataset.jiggleReady = 'true';
  }
}

function boot() {
  try {
    const app = new JiggleApp();
    window.__jiggleApp = app;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('JigglePaint failed to start:', error);
    const root = document.getElementById('app');
    if (root) {
      root.innerHTML =
        '<div style="padding:32px;font-family:system-ui,sans-serif;max-width:640px;margin:0 auto">' +
        '<h1 style="font-size:22px">JigglePaint could not start</h1>' +
        `<pre style="white-space:pre-wrap;background:#fff;border:2px solid #1f1d2b;border-radius:10px;padding:12px">${escapeHtml(
          error instanceof Error ? error.stack || error.message : String(error),
        )}</pre>` +
        '<p>Try reloading. If it keeps happening, check the browser console.</p></div>';
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
