# JigglePaint

**Draw wiggly pixel art in your browser. Export it as a looping GIF or video.**

JigglePaint is a tiny, local-first drawing toy: pick a candy color, drag on the pixel canvas, and
every line springs to life with a deterministic wiggle. When it feels right, export an animated
GIF (loops forever) or a video (MP4 where supported, WebM otherwise) — no accounts, no uploads,
no tracking.

Built as a zero-build static web app so it can ship as a PWA today and be wrapped as an Android
app later with Capacitor. See [`PLAN.md`](PLAN.md) for the product roadmap and
[`docs/ANDROID.md`](docs/ANDROID.md) for the Android packaging runbook.

![JigglePaint desktop screenshot](docs/screenshots/desktop.png)

## Features (v0.1)

- **Pixel canvas** — 320×320 by default (presets 256 / 320 / 512 / 384×216), crisp nearest-neighbor
  upscale.
- **18 colors** — curated candy palette plus a custom color picker.
- **8 animated brushes** — Scribble, Pencil, Marker, Spray, Bubbles, Zigzag, Wobble, Dashes.
  Each brush has its own wiggle motion; brush size 1–24.
- **Live animation** — play/pause, wiggle amplitude (20–200 %), animation speed (25–250 %),
  deterministic so screen and export match.
- **Eraser, undo/redo (80 steps), clear canvas**, 5 background colors, canvas size presets.
- **Light & dark themes** — one-click sun/moon toggle (`T`), remembers your choice, and follows your
  OS `prefers-color-scheme` until you pick one. Both themes keep the chunky pixel-art look.
- **Autosave** to localStorage + save/load project files (`.jigglepaint.json`).
- **Exports**
  - **GIF**: fps 10/12/15/20, loop length 1–4 s, 1×/2×/3× size, 32–256 colors, infinite loop.
  - **Video**: MP4 (H.264) where the browser supports it, WebM (VP9/VP8) fallback, 24/30/60 fps,
    1×–3× size, real-time capture.
  - **PNG**: snapshot of the current wiggle moment.
- **Mobile-ready** — true responsive layout, canvas-first ordering, 44 px touch targets, pointer
  events for mouse/finger/stylus.
- **Offline PWA** — installable manifest, generated icons, service worker with offline app shell.
- **Zero runtime dependencies** (the vendored MIT `gifenc` ESM build is the only third-party code
  that ships), no build step, no CDN.

![JigglePaint mobile screenshot](docs/screenshots/mobile.png)

Dark mode keeps the same pixel-art toy aesthetic and can follow your OS preference:

![JigglePaint dark mode screenshot](docs/screenshots/dark.png)

## Quick start

```bash
npm install
npm run dev        # → http://127.0.0.1:4180  (set PORT=… to change)
```

Any static file server works too — the app is plain ES modules:

```bash
python3 -m http.server 8080
# or: npx serve .
```

> ES modules must be served over HTTP; opening `index.html` via `file://` will not work.

## Controls

| Action | Input |
|---|---|
| Draw | Drag on the canvas (mouse / finger / stylus) |
| Brush / eraser | `B` / `E`, or the Tools buttons |
| Switch brush | `1`–`8` or click a brush card |
| Undo / redo | `Ctrl/Cmd+Z` / `Shift+Ctrl/Cmd+Z` (or `Ctrl+Y`) |
| Play / pause animation | `Space` or the play button |
| Toggle light / dark theme | `T` or the sun/moon button in the header |
| Export | **Export** button → GIF / Video / PNG |
| Change color | Palette swatch or the custom color input |
| Clear canvas | **Clear canvas** (asks for confirmation, undoable) |

## Testing

```bash
npm install
npx playwright install --with-deps chromium   # first time only (E2E browsers)
npm test             # 52 unit tests: engine, GIF encoder, exporter contracts (node --test)
npm run test:e2e     # Playwright: boot, drawing, undo/redo, real GIF/MP4/PNG downloads + ffprobe checks
npm run test:all     # both
```

The E2E suite writes screenshots to `tests/e2e/screenshots/` and exported artifacts to
`tests/e2e/downloads/`, and validates them with `ffprobe` (frame counts, dimensions, duration,
codec) plus magic-byte checks. It covers desktop 1440×900 and mobile 390×844 (touch).

## Project structure

```
index.html, styles.css      app shell + design system
manifest.webmanifest, sw.js PWA manifest + network-first offline service worker
icons/, assets/fonts/       generated pixel icons; Silkscreen font (OFL)
src/app.js                  controller: state, animation loop, undo, autosave, export, test API
src/ui.js                   DOM controls, dialogs, export options, keyboard shortcuts
src/input.js                pointer/pen/touch input
src/engine/                 project model, renderer, brushes, geometry, noise, color, history
src/export/                 GIF (worker + pure encoder), video, PNG, filename helpers
src/vendor/                 gifenc ESM build + license
tests/unit/                 engine + exporter unit tests
tests/e2e/                  Playwright specs + helpers
scripts/serve.mjs           zero-dependency static dev server
scripts/gen-icons.mjs       dependency-free PNG/SVG icon generator
PLAN.md                     product plan, competitive snapshot, roadmap
docs/CONTRACTS.md           module contracts (used while building with a team)
docs/ANDROID.md             Capacitor/Android packaging runbook
```

## Browser support

Chrome/Edge 111+, Firefox 113+, Safari 16.4+.

- **GIF/PNG export** works everywhere (module worker with main-thread fallback).
- **Video export** depends on `MediaRecorder` + `canvas.captureStream`: MP4/H.264 on Chromium-based
  browsers, WebM (VP9/VP8) elsewhere; if unsupported the app says so and GIF/PNG still work.
- The app is fully usable offline after the first load (service worker caches the app shell).

## Privacy

Everything stays on the device: drawings live in `localStorage` / project files, exports are
generated in the browser, and there are no third-party requests, analytics, cookies, or accounts.

## Credits & license

- Code: [MIT](LICENSE).
- GIF encoding: [`gifenc`](https://github.com/mattdesl/gifenc) by Matt DesLauriers (MIT) —
  vendored at `src/vendor/gifenc.esm.js`; license included.
- Pixel font: [Silkscreen](https://github.com/googlefonts/silkscreen) by Jason Kottke (SIL Open
  Font License 1.1) — vendored at `assets/fonts/`; license included.
- Design and implementation are original; WigglyPaint was used only as public feature inspiration
  (see the competitive snapshot in `PLAN.md`).
