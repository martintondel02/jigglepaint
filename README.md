<div align="center">

# JigglePaint

**Draw wiggly pixel art. Export a looping GIF or video.**
A tiny, local-first drawing toy that runs in the browser and on Android.

[![Latest release](https://img.shields.io/github/v/release/martintondel02/jigglepaint?style=flat-square&color=ff4d5e&label=release)](https://github.com/martintondel02/jigglepaint/releases/latest)
[![Android APK](https://img.shields.io/badge/Android-APK-3ddc84?style=flat-square&logo=android&logoColor=white)](https://github.com/martintondel02/jigglepaint/releases/latest)
[![PWA](https://img.shields.io/badge/PWA-installable-%234361ee?style=flat-square)](https://github.com/martintondel02/jigglepaint)
[![License: MIT](https://img.shields.io/badge/license-MIT-1f1d2b?style=flat-square)](LICENSE)
[![Build APK](https://img.shields.io/github/actions/workflow/status/martintondel02/jigglepaint/android.yml?style=flat-square&label=APK%20build)](https://github.com/martintondel02/jigglepaint/actions/workflows/android.yml)

[**Download the Android APK**](https://github.com/martintondel02/jigglepaint/releases/latest) · [Try the web version](https://martintondel02.github.io/jigglepaint/) · [Roadmap](PLAN.md)

<img src="docs/screenshots/desktop.png" alt="JigglePaint desktop editor with colorful wiggly pixel-art strokes" width="820" />

</div>

## ✨ What is JigglePaint?

JigglePaint is a small drawing app where **every line comes alive**. Pick a candy color, drag on the
low-resolution pixel canvas, and the strokes wiggle, boil, fizz and bounce in real time. When it
looks right, export it as a **looping GIF**, an **MP4/WebM video**, or a **PNG** — all generated on
your device.

No accounts, no uploads, no tracking, no build step, no frameworks. The whole app is plain
JavaScript, CSS and Canvas that ships as a static web app, an installable PWA, and a native Android
app via [Capacitor](https://capacitorjs.com/).

## 📲 Install on Android

1. Open the [latest release](https://github.com/martintondel02/jigglepaint/releases/latest) on your phone.
2. Download the `jigglepaint-*.apk` file.
3. Tap it, and allow installing from this source when Android asks (this is a normal sideload; the
   APK is signed, just not distributed through Google Play yet).
4. Draw something wiggly. Export → the Android **share sheet** lets you save it to Files/Photos or
   send it straight to Discord, Messages, Instagram, etc.

**Requires:** Android 8.0+ (API 26). Works offline, no permissions beyond internet for the WebView shell.

<div align="center">
  <img src="docs/screenshots/android-light.png" alt="JigglePaint running on a Nothing Phone (Android 17)" width="290" />
  <img src="docs/screenshots/android-export.png" alt="Android export sheet: Save to Photos, Copy, Share, Snapchat" width="290" />
</div>

> The APK is signed with a development key that is committed in the repo so sideload updates keep
> working. It is not a Play Store signing key — see [docs/ANDROID.md](docs/ANDROID.md) if you want
> to publish it.

## 🖌️ Features

- **Pixel canvas** — 320×320 by default, up to 512² and wide 384×216; crisp nearest-neighbor upscale.
- **18 colors** — a curated candy palette plus a custom color picker.
- **8 animated brushes** — Scribble, Pencil, Marker, Spray, Bubbles, Zigzag, Wobble, Dashes, each with
  its own wiggle personality. Brush size 1–24.
- **Live animation** — play/pause, Wiggle amplitude (20–200 %), Speed (25–250 %). Deterministic, so
  the export matches the screen exactly.
- **Eraser, undo/redo** (80 steps), clear canvas, 5 canvas backgrounds, canvas size presets.
- **Light & dark themes** — sun/moon toggle (`T`), follows your OS preference until you choose, and
  remembers the choice. The artwork and exports are theme-independent.
- **Autosave + project files** — drawings persist locally; save/load `.jigglepaint.json` projects.
- **Exports**
  - **GIF** — 10–20 fps, 1–4 s loop, 1–3× resolution, 32–256 colors, infinite loop.
  - **Video** — MP4 (H.264) where supported, WebM (VP9/VP8) otherwise, 24–60 fps.
  - **PNG** — a still of the current wiggle moment.
  - On the web, exports download directly.
- **Android export sheet** — after exporting, a result sheet shows a live GIF/video preview with:
  - **Save to Photos** — writes the GIF/PNG to `Pictures/JigglePaint` or the video to
    `Movies/JigglePaint` via Android MediaStore (camera roll).
  - **Copy** — puts the file on the clipboard so it can be pasted into a chat.
  - **Share…** — the standard Android share sheet.
  - **Snapchat** — one tap opens Snapchat with the actual GIF attached, ready to send.
- **Mobile-first** — real responsive layout, canvas-first ordering, 44 px touch targets, pointer
  events for mouse / finger / stylus.
- **Offline PWA** — installable, service worker app-shell cache.
- **Native niceties (Android)** — share sheet, haptics on export, themed status bar, hardware back
  button handling.

<div align="center">
  <img src="docs/screenshots/dark.png" alt="JigglePaint dark mode" width="49%" />
  <img src="docs/screenshots/mobile.png" alt="JigglePaint on a phone" width="24%" />
</div>

## 🚀 Quick start (web)

**Try it now:** <https://martintondel02.github.io/jigglepaint/> — installable as a PWA.

Run it locally:

```bash
git clone https://github.com/martintondel02/jigglepaint.git
cd jigglepaint
npm install
npm run dev          # → http://127.0.0.1:4180
```

Any static file server works too — it's plain ES modules (must be served over HTTP).

```bash
python3 -m http.server 8080
```

## 📱 Build the Android app

Prerequisites: **Node 22+**, **JDK 21**, **Android SDK 36** (platform + build-tools).

```bash
npm install
npm run android:sync      # build web bundle (www/) + copy it into the native project
npm run android:apk       # → android/app/build/outputs/apk/release/app-release.apk
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

Useful scripts:

| Command | What it does |
|---|---|
| `npm run build:web` | Assemble the runtime web bundle into `www/` |
| `npm run android:sync` | `build:web` + `cap sync android` plus plugin sync |
| `npm run android:debug` | Build an installable debug APK |
| `npm run android:apk` | Build the signed release APK |
| `npm run android:icons` | Regenerate PWA icons, Android adaptive icons and splash screens |

GitHub Actions also builds an APK on every push — see
[`.github/workflows/android.yml`](.github/workflows/android.yml).

## 🧪 Tests

```bash
npm install
npx playwright install --with-deps chromium   # first time only
npm test             # 52 unit tests: engine, GIF encoder, exporter contracts
npm run test:e2e     # 27 Playwright tests: desktop, mobile, exports, dark mode
npm run test:all     # both
```

The E2E suite drives the real UI: paints with multiple colors, exercises undo/redo, brushes, sliders,
play/pause, eraser, themes, and runs real GIF/PNG/MP4 exports through the UI and the
`window.__jiggle` test API — validating artifacts with `ffprobe` and byte-level parsers.

## 🏗️ Project structure

```
index.html, styles.css        App shell + design system (light/dark tokens)
manifest.webmanifest, sw.js    PWA manifest + offline service worker
icons/, assets/fonts/          Generated pixel icons, vendored Silkscreen font (OFL)
resources/                     Source icon/splash art for Android asset generation
capacitor.config.json          Capacitor app config (appId com.jigglepaint.app)
android/                       Native Android project (Capacitor)
www/                           Generated web bundle shipped to Android (gitignored)
src/app.js                     App controller: state, animation loop, undo, autosave, exports
src/native.js                  Capacitor bridge: share sheet, haptics, status bar, back button
src/ui.js                      DOM controls, dialogs, export options, keyboard shortcuts, theme
src/input.js                   Pointer/pen/touch input
src/engine/                    Project model, renderer, brushes, geometry, noise, color, history
src/export/                    GIF (worker + pure encoder), video, PNG, filename helpers
src/vendor/gifenc.esm.js       Vendored MIT GIF encoder
tests/unit/, tests/e2e/        Unit + Playwright suites
scripts/                       Static dev server, web-bundle builder, icon generator
PLAN.md                        Product plan, competitive snapshot, roadmap
docs/ANDROID.md                Capacitor/Play Store runbook
docs/CONTRACTS.md              Module contracts used to build the app
```

### How the wiggle works

Each stroke is a sparse polyline. Every animation frame the renderer resamples the path, computes a
deterministic offset per stamp from `hash(stroke.seed, index)` and a sine/triangle/boil wave, and
draws un-antialiased pixel stamps into an offscreen art layer. Erasers punch holes in that layer so
they reveal the canvas background. Rendering is deterministic — the same project and time produce
the same pixels on screen and in exports.

## 🗺️ Roadmap

See [**PLAN.md**](PLAN.md) for the full product plan. Highlights:

- ✅ v0.1 — browser MVP: 18 colors, 8 brushes, GIF/MP4/PNG export, PWA.
- ✅ v0.2 — light/dark themes.
- ✅ v0.3 — Android app (Capacitor): share sheet, haptics, status bar, signed APK, CI build,
  GitHub releases.
- ✅ v0.4 — Android export sheet: **save to camera roll**, copy to clipboard,
  **one-tap Snapchat share**, native share intents via a custom MediaStore/FileProvider plugin.
- 🔜 Frame timeline + onion skin (the one big WigglyPaint-parity feature).
- 🔜 Palette presets, background image layers, more canvas ratios, local gallery.
- 🔜 WebCodecs MP4 export, transparent GIF, export presets for social platforms.
- 🔜 Optional community gallery, AI paint, Play Store release, iOS build.

## 🔒 Privacy

Everything stays on your device. Drawings live in `localStorage`/project files, exports are generated
in the browser/WebView, and there are no third-party scripts, analytics, cookies, accounts, or
network requests after load.

## 🛠️ Tech

Zero-build ES modules · Canvas 2D · deterministic hash-based animation · Web Workers for GIF encoding ·
MediaRecorder for video · Service Worker PWA · Capacitor 9 Android shell.

## 📄 License & credits

- Code: [MIT](LICENSE).
- GIF encoding: [`gifenc`](https://github.com/mattdesl/gifenc) by Matt DesLauriers (MIT), vendored.
- Pixel font: [Silkscreen](https://github.com/googlefonts/silkscreen) by Jason Kottke (SIL OFL 1.1).
- Design and implementation are original; [wigglypaint.com](https://wigglypaint.com) was used only as
  public feature inspiration (see the competitive snapshot in [PLAN.md](PLAN.md)).
