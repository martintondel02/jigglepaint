# JigglePaint — Module Contracts & Conventions

Canonical interface document. **Read this before writing code.** The Lead owns this file.

## What we are building

**JigglePaint** — a browser-based animated pixel-art drawing app "similar to wigglypaint.com":
draw with colorful animated (wiggly/jittery) brushes on a low-res pixel canvas, watch it come
alive in real time, export a looping GIF or a video. Zero build step: plain ES modules served
statically. Later wrapped as an Android app (Capacitor plan in `docs/ANDROID.md`).

Non-goals for v0.1 (MVP): accounts, community gallery, multi-frame timeline, AI features.
Those live in `PLAN.md` milestones.

## Stack & hard rules

- Vanilla ES2022 JavaScript, HTML, CSS. **No frameworks, no build step, no runtime CDN/network requests.**
- Runtime runs from static files served over HTTP: `npm run dev` → `http://127.0.0.1:4180`.
- Only runtime dependency: `gifenc` (MIT), vendored at `src/vendor/gifenc.esm.js`.
- Dev dependency: `playwright@1.65.2` (browsers are pre-cached; do not download browsers).
- Do **not** edit `package.json`, `docs/CONTRACTS.md`, or files outside your assigned write scope.
  Message the Lead if a script/dependency change is needed.
- Do **not** run `git` commands (the Lead commits). Do not spawn other agents.
- Browser support target: Chrome/Edge 111+, Firefox 113+, Safari 16.4+ (module workers optional
  fallback required), Android WebView (Chromium 120+).

## Repo layout & ownership

| Path | Owner | Contents |
|---|---|---|
| `index.html`, `styles.css` | Lead | App shell, layout, theme |
| `src/engine/**`, `src/input.js`, `src/ui.js`, `src/app.js`, `src/storage.js` | Lead | Core app |
| `src/vendor/**` | Lead | Vendored gifenc ESM + license |
| `src/export/**` | **export-dev** | GIF / video / PNG exporters |
| `tests/unit/export-*.test.mjs`, `tests/export-harness.html` | **export-dev** | Exporter unit tests + manual harness |
| `tests/e2e/**`, `playwright.config.mjs`, `docs/ANDROID.md` | **qa-harness** | Browser E2E suite, Android plan |
| `scripts/serve.mjs`, `scripts/gen-icons.mjs` | Lead | Static dev server, icon generator |
| `PLAN.md`, `README.md` | Lead | Plan + docs |

Shared filesystem, disjoint write scopes. Keep diffs confined to your scope.

## Code style

- 2-space indent, single quotes, semicolons, trailing commas in multiline literals.
- Named exports, `export function` / `export class`; no default exports.
- JSDoc on every exported function (params + return type).
- No `console.log` in library modules (tests/harness may log). Throw `Error` with actionable messages.
- Guard against zero-length input, NaN points, and unsupported browser APIs.
- Deterministic where it matters (same project + same time ⇒ same pixels).

## Data model (`src/engine/project.js`)

```js
/** Logical canvas is LOW-RES pixel art; UI upscales with image-rendering: pixelated. */
const project = {
  v: 1,
  width: 320,            // logical pixels, 16..1024, integer
  height: 320,
  bg: '#fdfbf4',         // CSS hex, drawn as background every frame
  strokes: [
    {
      id: 's_1a2b3c',    // unique string
      brush: 'scribble', // id from BRUSHES (see below)
      color: '#ff4d5e',  // CSS hex; ignored for eraser strokes
      size: 3,           // logical px diameter-ish, 1..48
      seed: 123456,      // uint32, drives deterministic wiggle phases
      erase: false,      // true ⇒ destination-out stamping
      points: [[160.5, 120.25], ...] // sampled pointer path, logical px, >= 1 point
    }
  ],
  settings: { wiggle: 1, speed: 1, playing: true } // wiggle/speed are multipliers ~0.2..2
};
```

Brush IDs (exact strings): `scribble`, `pencil`, `marker`, `spray`, `bubbles`, `zigzag`,
`wobble`, `dashes`. The Lead exports `BRUSHES` (array of `{id, name, defaultSize, hint}`)
from `src/engine/brushes.js` for UI/tests.

Palette (exact hex values, exported by `src/engine/color.js` as `PALETTE`):

```
#1f1d2b  #fdfbf4  #ff4d5e  #ff8c42  #ffd23f  #b8f24a  #3ddc84  #2ec4b6  #4cc9f0
#4361ee  #7b5cff  #b15cff  #ff7ad9  #ff3fa4  #a9744f  #8a8fa3  #f6c6a8  #2d4a3e
```

## Renderer API (`src/engine/renderer.js`) — Lead implements

```js
export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas  canvas is sized to project.width × project.height
   * @param {ReturnType<import('./project.js').createProject>} project
   */
  constructor(canvas, project);

  /** Draw the complete scene at animation time `time` seconds. Clears bg first. */
  render(time /** @type {number} */) {}

  /** Draw the scene into any 2D context of the logical size (used by exporters). */
  renderInto(ctx, time) {}
}
```

## Export API contract — **export-dev implements these exact signatures**

All exporters are browser modules in `src/export/`. They must import `../vendor/gifenc.esm.js`
for GIF (never a CDN). `renderFrame` is supplied by the app; it draws the frame at animation
time `time` into the provided 2D context **at logical `width × height`**:

```js
/** @typedef {(time: number, ctx: CanvasRenderingContext2D) => void} RenderFrame */
```

### `src/export/gif-core.js` (pure, Node-testable — no DOM)

```js
/**
 * Encode RGBA frames into an animated GIF89a (infinite loop).
 * @param {object} opts
 * @param {Uint8Array[]} opts.frames  RGBA bytes, each exactly width*height*4
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {number} [opts.fps=12]
 * @param {number} [opts.maxColors=128]  2..256
 * @param {(fraction:number)=>void} [opts.onProgress]
 * @returns {Uint8Array} GIF file bytes
 */
export function encodeGif(opts) {}
```

Implementation notes: derive one consistent global palette from a sample of all frames
(`quantize(..., maxColors)`), `applyPalette` per frame, `writeFrame` with the palette only on
frame 0, `delay: Math.round(1000/fps)` ms, `repeat: 0` (forever), `finish()`, `bytes()`.
Handle fully-transparent pixels via `rgba4444`+`oneBitAlpha` only if you support transparency;
MVP export always has an opaque background, so RGB palette is fine.

### `src/export/gif.js` (browser orchestration)

```js
/**
 * @param {object} opts
 * @param {RenderFrame} opts.renderFrame
 * @param {number} opts.width      logical width
 * @param {number} opts.height     logical height
 * @param {number} [opts.fps=12]
 * @param {number} [opts.duration=2]     seconds; frameCount = max(1, round(fps*duration))
 * @param {number} [opts.maxColors=128]
 * @param {number} [opts.scale=2]        integer nearest-neighbor upscale (1..4)
 * @param {(fraction:number)=>void} [opts.onProgress]
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<Blob>} type 'image/gif', correct for `URL.createObjectURL`
 */
export async function exportGif(opts) {}
```

Requirements: render all frames offscreen (do not touch the on-screen canvas); upscale with
`imageSmoothingEnabled = false` when `scale > 1`; encode in a **module worker**
(`./gif-worker.js`) when `Worker` is available, transferring RGBA buffers, with a graceful
main-thread fallback; report progress 0→1; honor `signal` between frames; validate
`frames.length >= 1` and `width*height*4` byte length; throw descriptive `Error` otherwise.
`gif-worker.js` may import `gif-core.js` (module worker). No DOM usage in the worker.

### `src/export/video.js` (browser)

```js
/** @returns {string|null} e.g. 'video/webm;codecs=vp9' or 'video/mp4;codecs=avc1.42E01E' */
export function getSupportedVideoMimeType() {}

/**
 * @param {object} opts
 * @param {RenderFrame} opts.renderFrame
 * @param {number} opts.width @param {number} opts.height
 * @param {number} [opts.fps=30]
 * @param {number} [opts.duration=2]   seconds of real-time capture
 * @param {number} [opts.scale=2]
 * @param {number} [opts.bitsPerSecond=8000000]
 * @param {(fraction:number)=>void} [opts.onProgress]
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<{blob: Blob, mimeType: string, extension: 'webm'|'mp4'}>}
 */
export async function exportVideo(opts) {}
```

Requirements: negotiate mime via `MediaRecorder.isTypeSupported` over
`['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9',
'video/webm;codecs=vp8', 'video/webm']`; `canvas.captureStream(fps)`; render in real time from
`t=0..duration` with `requestAnimationFrame` (always include a final frame); stop recorder,
wait for `onstop`, assemble Blob with the recorder's mimeType; map extension from mimeType;
throw a clear `Error` when `MediaRecorder`/`captureStream` is unavailable. Must never leave a
recorder/track running after resolution or rejection (cleanup in `finally`).

### `src/export/png.js`

```js
/**
 * @param {object} opts
 * @param {RenderFrame} opts.renderFrame
 * @param {number} opts.width @param {number} opts.height
 * @param {number} [opts.scale=2]
 * @param {number} [opts.time=0]   animation time in seconds
 * @returns {Promise<Blob>} type 'image/png'
 */
export async function exportPng(opts) {}
```

### `src/export/filename.js`

```js
/** @returns {string} e.g. 'jigglepaint-gif-20261207-225130.gif' (local time, no colons) */
export function exportFileName(kind, date = new Date()) {}
```

`kind` ∈ `'gif' | 'video' | 'png' | 'project'`; use the passed date so tests are deterministic.

## App test hooks — Lead provides on `window`

QA targets these; they exist in every build (harmless, no secrets):

```js
window.__jiggle = {
  ready: true,                      // set when app fully initialized
  version: '0.1.0',
  getProject(),                     // deep clone of the data model
  getState(),                       // {strokeCount, colorsUsed, brushId, tool, playing, palette, wiggle, speed}
  setColor(hex), setBrush(id), setTool('brush'|'eraser'), setPlaying(bool),
  setWiggle(mult), setSpeed(mult),
  addTestStroke({points, color, brush, size, erase}),  // deterministic test drawing
  clear(), undo(), redo(),
  whenIdle(),                       // Promise resolving after the next rendered frame
  exportGif(opts),                  // Promise<Blob>, opts forwarded to exportGif
  exportVideo(opts),                // Promise<{blob,mimeType,extension}>
  exportPng(opts),                  // Promise<Blob>
};
```

## Dev server & commands

- `npm run dev` → `http://127.0.0.1:4180` (static server, no cache, `PORT` env overrides).
- `npm test` → Node unit tests in `tests/unit/*.test.mjs` (`node --test`).
- `npm run test:e2e` → Playwright (config owned by qa-harness; `webServer` starts `npm run dev`).
- Unit tests must not require network, canvas, or a browser. GIF tests use synthetic RGBA frames
  and parse the resulting bytes (magic `GIF89a`, logical screen size, image-descriptor count,
  trailer `0x3B`, delay bytes).

## Definition of done (both teammates)

1. Code implements the contract exactly; imports resolve from the repo root via relative paths.
2. Your tests exist and pass (`npm test` / `npm run test:e2e` as applicable).
3. No writes outside your scope; no new dependencies; no console errors.
4. Send the Lead a concise report: files added, commands run + results, known limitations/risks.
5. Mark your shared task complete only after the above.
