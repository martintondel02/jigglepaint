# JigglePaint — Product & Build Plan

**One-liner:** a browser-based drawing toy where every line wiggles, with a candy-pixel
palette and one-tap export to looping GIF or video — built to become an Android app later.

**Status:** v0.4.0 (2026-12-08) — browser MVP, light/dark themes, the **Android app** and native **export delivery** (save to camera roll, clipboard, Snapchat share) are built and verified. This document is the living
plan: what shipped, the competitive snapshot, the architecture we chose, and the milestone
roadmap to the Android app and beyond.

---

## 1. Vision & positioning

Wiggly, dancing pixel-art drawings are *fun to watch* and *cheap to make*. WigglyPaint proved
the format works (browser + mobile apps, GIF-first, retro toy aesthetic). We build a
**privacy-first, offline-first, export-flexible** version of that toy:

- **Zero friction:** open the page, draw, it jiggles. No sign-up, no uploads, works offline.
- **Real creative control:** 18-color palette (vs. the 8-color default we benchmarked), 8 animated
  brushes, wiggle amplitude + speed controls, canvas sizes, and GIF/video export settings.
- **Made to ship to Android:** PWA today, Capacitor wrapper next (the same web code, native
  share/save), without a rewrite.
- **Original IP:** we studied wigglypaint.com's public behaviour for feature parity only — no
  code, assets, copy, or palette files are copied. Our art direction is a warm candy-pixel toy,
  not their System-7 pastiche.

## 2. What shipped in v0.1 (this delivery)

A working, tested browser app (`npm run dev` → `http://127.0.0.1:4180`):

| Area | Shipped |
|---|---|
| Canvas | Low-res pixel canvas, default 320×320, presets 256 / 320 / 512 / 384×216, nearest-neighbor upscale, 5 background colors |
| Colors | 18-color curated palette + custom color picker |
| Brushes | 8 animated brushes: Scribble, Pencil, Marker, Spray, Bubbles, Zigzag, Wobble, Dashes |
| Animation | Live deterministic wiggle, play/pause, Wiggle amplitude slider (20–200 %), Speed slider (25–250 %), single global loop |
| Editing | Undo/redo (80 steps), eraser, clear canvas, brush size 1–24, autosave to localStorage, save/load `.jigglepaint.json` project files |
| Theming | Light + dark UI themes with sun/moon toggle (`T`), system-preference aware until the user picks one, choice persisted; artwork/palette and exports are theme-independent |
| Export | Animated **GIF** (fps/length/size/colors options, loops forever), **video** (MP4 where supported, WebM fallback, 24/30/60 fps, 1×–3× scale), **PNG** snapshot |
| Mobile | Responsive layout with canvas-first ordering, horizontal palette/brush scroll rows, 44 px touch targets, pointer/touch/stylus input (`pointerdown` + coalesced events) |
| PWA | Web app manifest, 192/512/maskable icons, generated SVG icon + favicon, network-first service worker (offline app shell), installable |
| Android | Capacitor 9 app (minSdk 26, targetSdk 37): post-export result sheet with **Save to camera roll** (MediaStore → `Pictures/JigglePaint`, `Movies/JigglePaint`), **Copy** to clipboard, **Share** sheet and one-tap **Snapchat** share via a custom `ExportSaver` plugin; haptics, themed status bar, hardware back handling, adaptive icons + splash, signed release APK |
| Distribution | Public GitHub repo, GitHub Releases with APK + SHA-256, GitHub Actions APK build, GitHub Pages web deploy |
| Quality | 52 unit tests (engine + exporters), Playwright E2E suite (desktop + mobile + real exports + dark mode, ffprobe-validated), console-error-free boot |
| Perf/scale | No frameworks, no build step, no CDN, ~0 runtime dependencies except vendored `gifenc`; deterministic rendering so screen pixels match exported frames |

**Verified export evidence (headless Chromium, 320×320 project):**

- GIF: 640×640 (2× scale), 10 frames, 1.0 s, ~82 KB — `ffprobe` confirms dims/frames/duration.
- Video: MP4/H.264 (`video/mp4;codecs=avc1…`), 320×320, **1.014 s**, ~217 KB — WebM/VP9/VP8 negotiated as fallback.
- PNG: 640×640, valid PNG/IHDR.
- Boot: no console errors; `window.__jiggle` test API present; mobile 390×844 has zero horizontal overflow.

## 3. Competitive snapshot (public wigglypaint.com, tested 2026-12-07)

| Dimension | WigglyPaint (observed) | JigglePaint v0.1 | Our next step |
|---|---|---|---|
| Canvas | 355×261 fixed, 2× backing, pixelated | 320×320 default, presets incl. wide | Aspect presets (1:1, 4:5, 9:16) in M2 |
| Brushes | 6 visible cards (8 claimed), 4 sizes | 8 brushes, continuous size 1–24 | Brush options + custom stamp editor in M2 |
| Palette | 8 default colors, 30 preset palettes, 8 custom slots | 18 curated colors + custom picker | Palette presets/custom slots in M2 |
| Animation model | Timeline frames; each keyframe ≈ 3 wiggly poses; 10 fps GIF | Continuous deterministic wiggle + amplitude/speed; single frame | Multi-frame timeline with holds + onion skin in M1.5 |
| GIF export | Fixed 355×261, 10 fps, 100 ms/pose, infinite loop, no settings | fps 10–20, 1–4 s, 1–3× scale, 32–256 colors, infinite loop | Presets + file-size estimate in M2 |
| Video | Record flow → MP4/WebM 24 fps, watermark | Direct export MP4/WebM 24–60 fps, no watermark | WebCodecs frame-accurate export in M3 |
| Platform | Fixed 1024×684 desktop shell scaled 0.35× on phones; PWA manifest but **no service worker** | True responsive mobile layout; installable PWA with offline shell | Android via Capacitor (M4) |
| Layers/background | Drawing layers + image layers | Background colors (solid) | Background image layer + layer basics in M2 |
| Privacy | Local art, some analytics likely on site | 100 % local, zero third-party requests | Keep it that way (differentiator) |

**Takeaways:** the proven core is (1) pixel-art canvas, (2) animated brushes, (3) one-tap
animated GIF. We already exceed it on colors, brushes, export controls, and mobile usability.
The two gaps worth closing soon are the **frame timeline** and **Android distribution**.

## 4. Product principles

1. **Time-to-wiggle < 10 seconds.** No wizard, no onboarding modal; a hint on the canvas is enough.
2. **Local-first, privacy-first.** Nothing leaves the device unless the user explicitly shares.
   No accounts in v1. No third-party scripts, fonts, or analytics.
3. **Deterministic animation.** The exported GIF/video must match exactly what the user sees.
   Same project + same time ⇒ same pixels (hash-based wiggle, no `Math.random` in render).
4. **Pixel art stays crisp.** Draw at low resolution, upscale nearest-neighbor; no antialiasing
   in stamps, which also keeps GIF palettes small and clean.
5. **Every milestone ships.** Prefer a small complete toy over a large half-feature. Features are
   gated: MVP (done) → frames (M1.5) → depth (M2) → export pro (M3) → Android (M4) → growth (M5).
6. **The core is portable.** Pure-JS engine + Canvas 2D + Web APIs; no DOM assumptions in the
   renderer, so the same code runs in a PWA, a Capacitor WebView, or (later) Electron/iOS shell.

## 5. Target users & jobs to be done

- **Casual doodler (phone):** "I want to make a funny animated sticker in 30 seconds." → mobile-first
  layout, big palette, GIF export, share sheet (M2).
- **Pixel-art hobbyist (desktop):** "I want control over palette, brushes, wiggle, and file size."
  → palette presets, brush options, export settings, project files (M1.5–M2).
- **Meme/social creator:** "I need a looping GIF/video sized for Discord/Instagram/TikTok."
  → aspect presets, presets for platforms, MP4 (M2–M3).
- **Educator/streamer:** "A fun 5-minute activity that works offline." → PWA install, no accounts,
  no network (done).

## 6. Milestone roadmap

Estimates assume one part-time developer (the current setup) and are deliberately pessimistic.
Each milestone is independently shippable.

### M1 — Working browser MVP ✅ shipped 2026-12-07

Scope: multi-color pixel drawing, 8 animated brushes, live wiggle + controls, undo/redo,
GIF/MP4-WebM/PNG export, autosave + project files, responsive mobile, PWA shell, engine +
browser tests.

**Exit criteria (all met):** 18 colors and 8 brushes available and verified by tests; strokes
animate deterministically; GIF/MP4 exports produced through the UI and validated with ffprobe;
mobile 390×844 with no horizontal overflow and ≥44 px touch targets; no console errors.

### M1.5 — Frame timeline & WigglyPaint parity (2–4 days)

The single biggest parity gap. A "frame" is a full drawing state; wiggle keeps animating within
each frame; frames add a second layer of motion (blink, bounce, loop).

- Data model: `project.frames[]` = `{ id, strokes, holdMs }`, project-level `activeFrame`,
  `onionSkin` toggle. Migrate v1 projects into a single frame (versioned, lossless).
- UI: bottom timeline strip with thumbnails, `+ blank`, `copy frame`, `delete`, drag-reorder,
  play/pause, onion-skin ghost of the previous frame.
- Export: GIF walks frames × wiggle poses; per-frame hold times (default 100 ms); video records
  the full frame sequence; PNG exports the active frame.
- Nice-to-have: "3-pose auto wiggle" preset matching the proven GIF look (3 poses per frame at
  10 fps), plus a loop-count option.

**Exit criteria:** a 3-frame blinking face can be drawn, previewed with onion skin, and exported
as a GIF whose frame count = frames × poses (ffprobe-checked); existing v1 projects load.

### M2 — Creative depth & ergonomics (1–2 weeks)

- **Palettes:** 12–20 preset palettes (8-color and 16-color), 8 custom slots, foreground/background
  swap, recent colors; default remains our 18-color palette.
- **Backgrounds:** image import as a background layer (client-side only), "transparent" option
  that exports transparent GIF (1-bit alpha) and alpha WebM.
- **Brush depth:** brush size presets (S/M/L/XL), per-brush option (wiggle amount, density,
  dash pattern), eyedropper, mirror mode, pixel-perfect line mode.
- **Canvas presets:** 1:1, 4:5, 9:16, 16:9, custom size up to 1024²; resize warning; autosave
  version history (last 5).
- **Local gallery:** save/load unlimited local projects (IndexedDB), thumbnails, rename/delete.
- **Polish:** keyboard-only flow, screen-reader labels for all controls, reduced-motion mode
  (starts paused with a "play" hint), onboarding tour (3 steps), i18n scaffolding (en first).
- **Perf pass:** OffscreenCanvas rendering + dirty-rect caching, target 60 fps with 500 strokes
  on desktop, 30 fps on a mid-range Android.

**Exit criteria:** transparent GIF verified by ffprobe pixel alpha probe; 9:16 export works;
gallery persists across reload; Lighthouse PWA installability + ≥90 performance/accessibility;
a 5-minute soak test does not leak memory beyond 10 %.

### M3 — Export pro & performance (2–3 weeks)

- **WebCodecs MP4 pipeline:** deterministic frame-accurate MP4 (H.264) export in a worker,
  faster than real time and independent of tab visibility; MediaRecorder stays as fallback.
- **GIF pipeline:** multi-worker encode pool, smarter palette sampling (per-frame palettes when it
  helps), size estimates before export, preset profiles ("Discord ≤ 8 MB", "Instagram 1:1",
  "Sticker 512²"), optional ping-pong loop and repeat count.
- **More formats:** APNG, PNG sequence (zip), WebM with alpha, copy-GIF-to-clipboard (where supported).
- **Share & save:** Web Share API / native share later via Capacitor; File System Access API for
  "Save As" where available; download fallback everywhere.
- **Robustness:** memory guards for huge canvases, export cancellation everywhere, error surfacing,
  deterministic golden-image tests for the renderer.

**Exit criteria:** MP4 export completes (no real-time dependency) at 1080p/30 fps for a 5 s loop
under 10 s on desktop; exported files play in Chrome/Safari/ffprobe; GIF presets validated.

### M4 — Android app ✅ shell shipped in v0.3.0 (store release remaining)

Shipped: Capacitor 9 shell, native share/save flow, haptics, status bar, back button, adaptive icons/splash, signed APK on GitHub Releases, CI APK builds. Remaining: Play Store listing (Phase D).

Recommended path: **Capacitor** shell around the existing static web app (see `docs/ANDROID.md`
for the full runbook). Why not TWA/PWA-only: native share sheet, file save to Photos/Downloads,
haptics, splash/icons, Play Store presence, and room for native performance work — while keeping
one codebase.

- Phase A — shell: `npx cap init`, webDir = repo root, Android project, safe areas, back button
  handling, status bar color, splash + adaptive icons (generated by `@capacitor/assets`).
- Phase B — native bridges: `@capacitor/share` (share GIF/MP4), `@capacitor/filesystem` (save to
  Documents/MediaStore), `@capacitor/haptics` (subtle ticks on stroke end), keep-screen-awake
  during recording.
- Phase C — performance & device pass: mid-range Android (e.g. Pixel 4a / Galaxy A-series) 30 fps
  with 200 strokes, export GIF 640² < 5 s, WebView module-worker fallback verified, touch latency
  measured, orientation locked appropriately.
- Phase D — release: privacy policy (all local, no tracking), Data Safety form, store listing
  assets (icon, feature graphic, screenshots, GIF preview), internal testing → closed → production;
  CI builds a signed AAB.
- Future: iOS Capacitor build (same steps; Safari MediaRecorder/MP4 caveats to test), or native
  shell if performance demands it.

**Exit criteria:** signed AAB on Play internal testing; all v0.1 features work on a real device;
share + save tested; no crash in 30-minute monkey test; store listing approved.

### M5 — Growth & community (ongoing)

- **Community gallery** (opt-in): upload GIF + title/author; moderation queue; CDN storage
  (Cloudflare R2/Supabase Storage); like/feature; "remix" of public projects. This is the first
  milestone that requires a backend — keep it opt-in and privacy-explicit.
- **Accounts** only if gallery/cloud sync needs them (email magic link / OAuth). Local-only remains
  a first-class path.
- **AI paint** (prompt → wiggly doodle) as a separate opt-in tool, clearly labeled, using a server
  or on-device model; privacy policy update. WigglyPaint sells AI paint — a possible revenue line.
- **Templates & challenges:** daily doodle prompts, canvas templates, seasonal packs.
- **Monetization (recommended):** free core + one-time "Pro" unlock (extra brushes, palette packs,
  larger/transparent exports, no watermark if we ever add one) — no ads, no subscription for the
  core toy; optionally paid AI credits. Android store fees/one-time pricing to validate.
- **iOS** wrapper once Android is stable.

## 7. Architecture (as built)

**Decision: zero-build static ES modules + Canvas 2D.** Rationale: instant deploy anywhere
(static host), no toolchain/tree of dependencies to rot, trivially wrapped by Capacitor with
`webDir: '.'`, tiny payload, fully auditable, works offline. If the codebase grows past ~10k LOC
we may introduce Vite + TypeScript *at M2* as a dev-experience upgrade — the module boundaries
below are designed so that migration is mechanical.

```
index.html, styles.css        app shell + design system (no framework)
manifest.webmanifest, sw.js   PWA: installable + offline shell (network-first)
icons/, assets/fonts/         generated pixel icons, vendored Silkscreen (OFL)
src/app.js                    app controller: state, loop, undo, autosave, export orchestration,
                              window.__jiggle test API
src/ui.js                     DOM building, events, dialogs, toasts, export options, shortcuts
src/input.js                  pointer/pen/touch input, coalesced events, logical-pixel mapping
src/storage.js                localStorage autosave, project files, downloads
src/engine/project.js         data model, validation/sanitization, serialization
src/engine/renderer.js        stroke → animated pixel stamps; deterministic; eraser via art layer
src/engine/brushes.js         8 brush recipes (wave mode, amp/freq/speed, stamp type, pulse)
src/engine/geometry.js        RDP simplification + arc-length resampling with normals
src/engine/noise.js           hash-based deterministic randomness
src/engine/color.js           palette, hex utilities, contrast math
src/engine/history.js         snapshot undo/redo (strokes/bg/size)
src/export/gif-core.js        pure GIF89a encoder (Node-testable)
src/export/gif.js             browser GIF export: offscreen render, scale, worker, fallback
src/export/gif-worker.js      module worker around gif-core
src/export/video.js           MediaRecorder MP4/WebM capture with mime negotiation + cleanup
src/export/png.js             still-frame PNG export
src/export/filename.js        deterministic file names
src/vendor/gifenc.esm.js      vendored MIT GIF encoder (global-palette + LZW primitives)
tests/unit/                   node --test (engine + GIF core + exporter contracts)
tests/e2e/                    Playwright (desktop, mobile, real downloads, ffprobe validation)
docs/CONTRACTS.md             interface contracts used to split work across the team
docs/ANDROID.md               Capacitor runbook for M4
```

**Rendering model (the heart):**

1. The user draws a polyline; on pointer-up it is simplified (RDP, ε=0.55 px) and stored as a
   stroke (brush, color, size, seed, erase flag, points).
2. Every animation frame, each stroke is resampled at arc-length spacing (cache per stroke) and a
   pixel stamp is drawn at each sample. A deterministic per-sample phase from `hash(seed, index)`
   offsets the stamp perpendicular to the path: `sin(arc·freq + phase + t·speed)`. Brushes vary the
   wave mode (`sine`, `zigzag`, `boil`, `spray`), stamp shape (`square`, `disc`, `ring`, `dash`,
   `spray`) and size pulse. No antialiasing → crisp pixels and clean GIF palettes.
3. Art is drawn into an offscreen layer, then composited over the background. Eraser strokes use
   `destination-out` on that layer, so they reveal the background instead of punching transparency
   into exports.
4. Export time and screen time are the same function: `renderFrame(time)`. Amplitude comes from the
   project's Wiggle setting; Speed multiplies the clock. Deterministic → WYSIWYG exports.

**Data model (v1):** plain JSON, localStorage-safe, worker-transferable:

```json
{
  "v": 1, "width": 320, "height": 320, "bg": "#fdfbf4",
  "strokes": [{ "id": "s_…", "brush": "scribble", "color": "#ff4d5e",
                "size": 3, "seed": 123456, "erase": false, "points": [[10,20],[…]] }],
  "settings": { "wiggle": 1, "speed": 1, "playing": true }
}
```

**Export pipeline:**

- **GIF:** render N frames offscreen (N = fps × duration), nearest-neighbor upscale, sample one
  global palette across all frames (`gifenc.quantize`), encode in a module worker, NETSCAPE loop 0,
  delay = 1000/fps. Fallback to main-thread encoding if workers are unavailable. Verified by unit
  tests (byte-level GIF parser, determinism) and E2E (`ffprobe` frames/dims).
- **Video:** real-time `canvas.captureStream(fps)` + `MediaRecorder`; mime negotiation prefers
  `video/mp4;codecs=avc1`, then MP4, then WebM vp9/vp8. Real-time capture means a 2 s loop takes
  ~2 s; hidden tabs throw a clear error. Cleanup is guaranteed; no leftover recorder/tracks.
- **PNG:** current wiggle moment, 1×–3× nearest-neighbor.

## 8. Quality strategy

- **Unit (`npm test`):** 52 tests / 3 suites — deterministic noise, geometry resampling, project
  sanitization/round-trips, history, palette, all 8 brushes, GIF encoder byte format/determinism,
  exporter option validation, filename rules. No DOM/network required.
- **E2E (`npm run test:e2e`):** Playwright, Chromium, `webServer: npm run dev`. Boot/no-console-error,
  desktop + mobile layouts, real pointer/touch painting with 3+ colors, brush switching, undo/redo,
  sliders, play/pause, eraser, PNG/GIF/video downloads through the real UI, hook-based exports,
  magic-byte + `ffprobe` validation, screenshots for visual review.
- **CI (recommended):** GitHub Actions — Node 24, `npm ci`, `npm test`,
  `npx playwright install --with-deps chromium`, `npm run test:e2e`, upload screenshots + exported
  artifacts. Add a nightly smoke export on `main`.
- **Performance budget:** 60 fps desktop at 320² with 500 strokes; 30 fps mid-range Android with
  200 strokes; boot < 1 s desktop / < 2 s mobile; default GIF < 2 MB; no network after load.
- **Device matrix (M4):** Chrome/Firefox/Safari current, Android WebView 120+, iOS 17+ (later),
  390×844 and 360×800 phones, 768 tablet, 1440×900 desktop.

## 9. Risks & mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Renderer slows with many strokes | Medium | Per-stroke resample cache (done), point caps, OffscreenCanvas + worker (M2), dirty-rect caching, perf budget tests |
| GIF encode blocks the UI | Low now | Worker encode (done), multi-worker pool + size estimate (M3) |
| MediaRecorder codec variance / hidden tab | Medium | Ordered mime negotiation + clear errors (done), WebCodecs deterministic export (M3) |
| Android WebView module-worker gaps | Medium | Main-thread fallback verified in tests (done); device pass (M4) |
| Huge export files / store limits | Medium | Palette + scale + fps options, presets with size targets (M2/M3) |
| iOS/Safari gaps later | Medium | Target modern Safari at M3/M5; MediaRecorder/MP4 available in recent iOS; test matrix |
| Scope creep (frames, AI, community) | High | Milestone gates above; MVP already shipped; no backend until M5 |
| Brand/trademark confusion with WigglyPaint | Medium | Original name, art, palette, code; "similar to" positioning only; no copied assets; consider trademark check before store |
| Privacy claims vs future backend | Medium | Local-only until M5; opt-in gallery, explicit policy, no analytics in app |
| Store review delays | Medium | Privacy policy + Data Safety ready in M4 Phase D; internal testing early |
| Key-person / context loss | Low | Contracts + plan + tests are the documentation; deterministic test suite guards regressions |

## 10. Success metrics

- Activation: ≥ 80 % of visitors make a stroke; median time-to-first-stroke < 10 s.
- Creation: ≥ 30 % of sessions produce an export; export success ≥ 95 %.
- Retention: 7-day return ≥ 15 % (local-only app; no accounts needed).
- Quality: crash-free sessions ≥ 99.5 %, no console errors on boot, Lighthouse PWA installable.
- Performance: desktop 60 fps / mobile ≥ 30 fps at target stroke counts; default GIF ≤ 2 MB.
- Store (M4): install-to-first-drawing < 60 s; Play rating ≥ 4.3; crash rate < 1 %.

## 11. Timeline (part-time, one developer)

| Milestone | Estimate | Dependencies |
|---|---|---|
| M1 MVP | ✅ done (2026-12-07) | — |
| M1.5 Frames timeline | 2–4 days | M1 |
| M2 Depth & ergonomics | 1–2 weeks | M1.5 |
| M3 Export pro | 2–3 weeks | M2 (WebCodecs can start after M1.5) |
| M4 Android | ✅ shell + APK shipped v0.3.0; Play Store listing 3–5 days + review | M1.5–M2 |
| M5 Growth/community | ongoing | M4, backend decision |

Suggested order: **M1.5 → M4 shell (internal Android build) → M2 → M3 → M4 release → M5**. Wrapping
Android early de-risks the "will it ship?" question and gives real-device performance data before
further features.

## 12. Open questions (need your call)

1. **Name/brand:** keep "JigglePaint" as the working name? Domain + Play Store name should be checked
   before store work (avoid WigglyPaint confusion).
2. **Monetization:** free core + one-time Pro (recommended), ads, or fully free? Any AI feature
   budget/server allowed?
3. **Priority after MVP:** frames timeline first (recommended for parity) or Android app first?
   (We can do both: shell in parallel with frames.)
4. **iOS:** needed, or Android-only for now?
5. **Backend:** stay 100 % local until a gallery is proven, or plan accounts/cloud sync early?
6. **Social presets:** which platforms/sizes matter most (Discord stickers, Instagram 1:1/9:16,
   TikTok 9:16, plain square)?
7. **TypeScript/Vite:** stay zero-build for now (recommended) or move to a build pipeline at M2?
8. **Frames vs. layers:** which is more valuable to you for the "wigglypaint-like" feel — multiple
   animation frames (more expressive loops) or layers/background images (more polished art)?

## 13. How to run & verify (appendix)

```bash
npm install          # gifenc + playwright (browsers pre-cached in this environment)
npm run dev          # http://127.0.0.1:4180  (PORT=… to override)
npm test             # 52 unit tests (engine + GIF + exporter contracts)
npm run test:e2e     # Playwright: desktop, mobile, real GIF/MP4/PNG exports + ffprobe checks
npm run icons        # regenerate PWA icons (no image deps)
```

- App entry: `index.html` → `src/app.js`; test API on `window.__jiggle` (see `docs/CONTRACTS.md`).
- Export files are validated with `ffprobe`; GIF frames are also parsed byte-level in unit tests.
- Android runbook: `docs/ANDROID.md` (Capacitor steps, plugins, WebView notes, release checklist).

**v0.1 evidence:** see `README.md` (screenshot paths) and `tests/e2e/screenshots/` produced by the
E2E suite; exported GIF/video artifacts in `tests/e2e/downloads/`. Research notes in
`docs/CONTRACTS.md` conventions + this section.
