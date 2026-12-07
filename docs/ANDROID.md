# JigglePaint on Android — Capacitor packaging runbook

> **Status (v0.3.0, 2026-12-08): implemented and shipped.** The repo now contains a
> working Capacitor 9 Android project (`android/`), a signed release APK attached to the
> GitHub release, a CI workflow that builds APKs, native share-sheet delivery for
> GIF/MP4/PNG exports, themed status bar, export haptics, hardware back-button handling,
> generated adaptive icons + splash screens, and `npm run android:*` scripts.
>
> Practical notes from the build:
> - Capacitor 9.1.1, AGP 9.4.1, Gradle 9.8.2, JDK 21, `minSdk 26`, `targetSdk 37`,
>   `compileSdk 37` minor `2` (Android 17 platform from the SDK preview channel:
>   `sdkmanager --channel=2 --install "platforms;android-37.2" "build-tools;37.0.0"`).
> - The release keystore is committed deliberately at
>   `android/app/jigglepaint-release.jks` (password/alias: `jigglepaint`) so sideload
>   updates stay installable. Replace it with your own secret key before any Play Store
>   release.
> - Exports are written to the WebView cache via `@capacitor/filesystem` and opened with
>   `@capacitor/share`; the web build remains the fallback (normal download).
> - Remaining work is Phase D only: Play Store listing, privacy policy page, production
>   signing key, and Data Safety form.

## Export delivery plugin (`ExportSaverPlugin`)

The Android app delivers exports through a small in-repo Capacitor plugin
(`android/app/src/main/java/com/jigglepaint/app/ExportSaverPlugin.java`) instead of
relying on the generic share plugin, so camera-roll saving and app-targeted shares work:

| JS method (`src/native.js`) | Native behaviour |
|---|---|
| `saveExportToGalleryNative(blob, filename)` | On Android 10+: `MediaStore` insert into `Pictures/JigglePaint` (images/GIF/PNG) or `Movies/JigglePaint` (MP4/WebM), using `IS_PENDING` so half-written files never appear in the gallery. Android 8/9 writes to the public folder and runs `MediaScannerConnection`; `WRITE_EXTERNAL_STORAGE` is declared with `maxSdkVersion=28` and requested at runtime only there. |
| `shareExportNative(blob, filename, packageName?)` | Writes the bytes to the app cache, exposes them through the existing `FileProvider` (`${applicationId}.fileprovider`), and fires `ACTION_SEND` with the correct MIME type and `EXTRA_STREAM`. With a package name it targets that app directly (e.g. `com.snapchat.android`); otherwise it opens the system chooser. |
| `copyExportNative(blob, filename)` | Puts a `ClipData` content URI on the clipboard so the GIF can be pasted into chat apps. |
| `getNativeShareTargets()` | Reports which known apps (Snapchat, Instagram, WhatsApp, Telegram, Messages, Facebook) are installed. Package visibility is declared via `<queries>` in `AndroidManifest.xml`. |

The JS exposes these through `app.saveExportToGallery/shareExport/copyExport/getShareTargets`
and the UI shows the post-export **result sheet** (`#export-result-dialog`) only when
`isNative()` is true; the web build keeps the normal download flow.



Status: **plan** (web app + PWA are implemented; native shell is a later milestone).
Owner: qa-harness. Audience: whoever builds the Android wrapper. Keep this file in
sync with the app architecture if the stack/build model changes.

## 1. What we are wrapping today

JigglePaint is a deliberately zero-build, static ES-module web app. The runtime file
set that must ship in the APK/AAB is:

```
index.html, styles.css, manifest.webmanifest, sw.js
src/app.js, src/ui.js, src/input.js, src/storage.js
src/engine/{project,color,brushes,renderer,history,geometry,noise}.js
src/export/{gif,gif-core,gif-worker,video,png,filename,canvas-utils}.js
src/vendor/gifenc.esm.js
icons/{icon.svg,icon-192.png,icon-512.png,icon-maskable-512.png}
assets/fonts/silkscreen-{400,700}.woff2 + OFL.txt
```

Feature-relevant browser APIs in use (verify per Android WebView version):

| API | Where | Android WebView notes |
|---|---|---|
| Canvas 2D, `image-rendering: pixelated` | renderer, exporters | fine everywhere |
| Pointer Events + pressure | `src/input.js` | fine; add `touch-action: none` on canvas (already) |
| `MediaRecorder` + `canvas.captureStream(fps)` | `src/export/video.js` | supported on modern System WebView; container/codec support is device-dependent (see §7) |
| Module Worker (`gif-worker.js`, `type:'module'`) | `src/export/gif.js` | supported in WebView 80+; target Chromium 120+ makes this safe. `gif.js` already falls back to main-thread encoding if Worker fails |
| `OffscreenCanvas` | GIF/video frame capture | supported; app has fallbacks |
| `Blob` + `<a download>` | `src/storage.js` `downloadBlob()` | **does not work reliably inside a WebView**; native save/share path required (§6) |
| `localStorage` (`jigglepaint.project.v1`) | autosave | persists in WebView app data but can be evicted; project JSON export is the backup |
| Service Worker | `sw.js` | works on Capacitor's `https` scheme but is pointless for bundled assets — disable in native |

No external network requests, no CDN, no third-party runtime dependencies beyond the
vendored `gifenc`. This is ideal for offline packaging.

## 2. Why Capacitor (not TWA, not Cordova)

| Option | Verdict | Why |
|---|---|---|
| **Capacitor** (chosen) | ✅ | Bundles the static app inside the APK; native APIs (share sheet, filesystem, haptics, status bar); one WebView codebase also reusable for iOS later; no public HTTPS deployment required for Play distribution; plugin ecosystem maintained by Ionic; app is already a static `webDir` |
| **TWA (Trusted Web Activity / Bubblewrap)** | ❌ for v1 | Requires the app to be hosted on a public HTTPS origin with `.well-known/assetlinks.json`; no native file save/share, no haptics (only what the web has); install/update depends on Chrome + web deployment; GIF/video download UX in a TWA is poor. TWA is a fine *additional* channel later to reuse the PWA |
| **Cordova** | ❌ | Legacy tooling, weaker Android defaults; Capacitor is the maintained successor |
| **Native rewrite** | ❌ (for v0.x) | Duplicates the renderer/exporters; not worth it before product validation |
| **PWA only** | ⚠️ first milestone | Already works on Android Chrome and is the fallback; missing reliable "save to Photos/Downloads", share-sheet integration, haptics, and store presence |

Decision: **ship the PWA first (M0), then wrap the same static files with Capacitor
(M1)**. Do not fork the drawing/export code into native — keep one codebase.

## 3. PWA baseline (already in repo — verify before native work)

- `manifest.webmanifest`: name/short_name, `display: standalone`, `start_url: "./"`,
  theme/background colors, 192/512/maskable icons.
- `sw.js`: network-first same-origin GET with cache fallback, pre-cached app shell.
- `index.html` includes manifest, SVG favicon, apple-touch-icon, font preload,
  `viewport-fit=cover` (safe-area ready), theme-color.
- Offline test: DevTools → Network offline → reload → app must boot and draw.
- Installability: Chrome Android should offer "Add to Home screen"; verify no
  Lighthouse PWA regressions (HTTPS is required for SW — localhost is exempt).
- Gate the service worker off in the native shell (`if (!window.Capacitor?.isNativePlatform())`),
  because bundled assets are already local and a stale SW cache is the classic
  "white screen after update" bug.

## 4. Capacitor scaffold — concrete steps

Versions: use current stable Capacitor (`@capacitor/*` 7.x or 8.x at implementation
time — check https://capacitorjs.com/docs/upgrade; config below is compatible with
both). Prereqs: Node 20+, JDK 21, Android Studio (SDK 35/36), `ANDROID_HOME` set.

```bash
# 1. Tooling + Android platform + the native plugins we need
npm i -D @capacitor/cli @capacitor/assets
npm i @capacitor/core @capacitor/android \
      @capacitor/share @capacitor/filesystem @capacitor/haptics \
      @capacitor/status-bar @capacitor/app

# 2. Create the native project (config can also be authored by hand)
npx cap init "JigglePaint" art.jigglepaint.app --web-dir=www
npx cap add android
```

### webDir decision (important)

Capacitor copies **everything under `webDir`** into
`android/app/src/main/assets/public`. Two options:

- **Recommended — stage a clean `www/`:** add `scripts/cap-prepare.mjs` (zero deps,
  Node `fs.cp`) that copies exactly the runtime file list from §1 into `www/`, then
  run it before `cap sync`. Keeps `node_modules/`, `tests/`, `.git/` and docs out of
  the APK.
- Literal static root — `"webDir": "."` — also works because the app is served from
  the repo root (`scripts/serve.mjs` uses `process.cwd()`), but it copies
  `node_modules/playwright` (hundreds of MB) into the APK and slows every `cap sync`.
  Avoid unless the repo is split into an app-only static folder first.

`package.json` scripts (Lead owns `package.json`; request these):

```json
{
  "scripts": {
    "cap:prepare": "node scripts/cap-prepare.mjs",
    "cap:sync": "npm run cap:prepare && npx cap sync android",
    "cap:run": "npm run cap:sync && npx cap run android",
    "cap:open": "npx cap open android",
    "android:release": "npm run cap:sync && cd android && ./gradlew bundleRelease"
  }
}
```

### `capacitor.config.json`

```json
{
  "appId": "art.jigglepaint.app",
  "appName": "JigglePaint",
  "webDir": "www",
  "bundledWebRuntime": false,
  "server": {
    "androidScheme": "https"
  },
  "android": {
    "allowMixedContent": false,
    "captureInput": true,
    "webContentsDebuggingEnabled": false,
    "backgroundColor": "#f7efdf"
  },
  "plugins": {
    "SplashScreen": {
      "launchShowDuration": 600,
      "backgroundColor": "#f7efdf",
      "showSpinner": false
    },
    "StatusBar": {
      "style": "LIGHT",
      "backgroundColor": "#fdfbf4",
      "overlaysWebView": false
    }
  }
}
```

Notes: never set `server.url` for production (that turns the app into a thin remote
webview and breaks offline); use the bundled `https://localhost` scheme. `webContentsDebuggingEnabled`
should be `true` only for debug builds.

### Native project settings

- `android/variables.gradle`: `minSdkVersion` = Capacitor 7 default (23) or higher;
  raise to **26+** if it lets us drop WebView-era workarounds; `compileSdkVersion`/`targetSdkVersion` = latest Play-required API.
- App label, applicationId, versionName/versionCode in `android/app/build.gradle`
  (see §8).
- Manifest permissions: `VIBRATE` (haptics), `INTERNET` (keep — plugins and future
  updates expect it; the app itself makes no network calls). No storage permissions
  if using Cache + share sheet (scoped storage).
- `android:configChanges` for orientation/keyboard so a rotate does not reload the
  WebView and lose the drawing (verify; Capacitor default mostly handles it).

## 5. Icons and splash

```bash
npx capacitor-assets generate --android \
  --icon assets/store/icon-1024.png \
  --splash assets/store/splash-2732.png \
  --splash-dark assets/store/splash-dark-2732.png
```

- Generate from the same source art as `icons/icon-512.png`; Android needs adaptive
  icons (foreground 432×432dp safe zone + background) — `@capacitor/assets` derives
  them from the 1024 source. Keep the source art in `assets/store/` (new dir).
- Splash: 12th-gen Android splash API uses the launcher icon on a background color;
  keep the source simple. Test dark theme.
- Play Store assets are separate: 512×512 icon, 1024×500 feature graphic, at least
  2 phone screenshots (we already generate 1440×900 and 390×844 screenshots in
  `tests/e2e/screenshots/`; retake on device for store quality).

## 6. Save / share flow for exported GIF, WebM and PNG

The web export pipeline stays identical: `window.__jiggle.exportGif/exportVideo/exportPng`
(and the export dialog) return a `Blob`. Only the delivery step differs.

```js
// src/storage.js or a new src/native.js (feature-detect, lazy import)
import { Capacitor } from '@capacitor/core';

/** @param {Blob} blob @param {string} filename @param {string} mimeType */
async function deliverExport(blob, filename, mimeType) {
  if (!Capacitor.isNativePlatform()) {
    downloadBlob(blob, filename); // existing browser path
    return;
  }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);
  const base64 = await blobToBase64(blob); // FileReader; ~1.33x blob size in memory
  const { uri } = await Filesystem.writeFile({
    path: `exports/${filename}`,
    data: base64,
    directory: Directory.Cache,
    recursive: true,
  });
  await Share.share({
    title: filename,
    text: 'Made with JigglePaint',
    url: uri,
    files: [uri], // Capacitor 6+; FileProvider URI handled by the plugin
    dialogTitle: 'Share your wiggle',
  });
}
```

- **GIF/PNG:** small (tens of KB–a few MB) — base64 through Filesystem is fine and
  the Android share sheet sends them to Messages, WhatsApp, Instagram, Gmail, etc.
- **WebM/MP4:** share via `files: [uri]`; many social apps reject `video/webm`. When
  MediaRecorder negotiates MP4 (H.264) prefer that; otherwise default the dialog to
  GIF and label video as "WebM — some apps may not support". A future
  `@capacitor-community/media` (or custom MediaStore/`MediaCodec`) plugin can save to
  the Gallery / transcode; not required for v1.
- **"Save" as opposed to "Share":** add a second button using `Share.share`'s sheet
  (Android gives "Save to Files" there), or `@capacitor-community/media` for
  Gallery saves. Request a concrete decision before M2.
- Clean up `Directory.Cache` files on app start / after share where possible; cache
  can be evicted by the OS but stale exports accumulate.
- Large-video memory: base64 doubles peak memory. Cap video duration/scale
  (existing defaults: 2s @ scale 2 → 640×640) and reject exports on low-RAM devices
  when `performance.memory`-style signals say so (or always cap duration at 5s on
  Android).

## 7. Android WebView notes & risks

- **MediaRecorder + `captureStream`**: present in modern System WebView, but the
  supported containers/codecs vary by device. `getSupportedVideoMimeType()` already
  negotiates `mp4;avc1` → `mp4` → `webm;vp9` → `webm;vp8` → `webm`; re-test on a
  Samsung One UI device and a low-end MediaTek device. Always keep GIF+PNG exports
  fully functional when video is unsupported.
- **Module workers**: load `./gif-worker.js` over Capacitor's local `https` scheme;
  same-origin so module imports resolve. Keep the main-thread fallback tested — it
  is the safety net if a WebView rejects module workers.
- **OffscreenCanvas**: supported; ensure `willReadFrequently` is not set on the
  visible canvas in a way that hurts performance (renderer is already tuned), and
  prefer transferring buffers to the worker (already done).
- **Backgrounding / screen lock**: rAF stops and `MediaRecorder`/`captureStream` may
  stall or truncate when the app is backgrounded. Before recording, check
  `document.visibilityState === 'visible'`, warn otherwise, and add keep-awake
  (`@capacitor-community/keep-awake` or `navigator.wakeLock`) so a 2–10s recording
  does not stop when the display sleeps. GIF export is CPU-only and can finish in
  background, but the WebView may be frozen — treat all exports as foreground-only.
- **Back button**: register `App.addListener('backButton', ...)`; close the export
  or confirm `<dialog>` first (call `.close()`), otherwise `App.exitApp()`. Test
  with the export dialog and the clear-confirm dialog open.
- **localStorage eviction**: WebView app data survives restarts but can be cleared
  by the user/OS. Keep project JSON save/load as the real backup; optionally migrate
  autosave to `@capacitor/preferences` (async, same lifecycle) and offer "export
  project" on Android.
- **Edge-to-edge (Android 15+)**: system enforces edge-to-edge for targetSdk 35+;
  the CSS already uses `env(safe-area-inset-*)` and `viewport-fit=cover` — verify
  topbar/bottombar are not under system bars and that the StatusBar plugin config
  matches.
- **Touch & gestures**: keep `touch-action: none` on the canvas, prevent long-press
  context menus on brush previews, and test stylus/palm rejection (Pointer Events
  `pointerType`/pressure are already read by `input.js`).
- **Font scaling / display size**: Android font size 200% and display size "Largest"
  can break the 44px toolbar layout — retest `tests/e2e/mobile.spec.mjs` thresholds
  on-device.
- **Performance**: 320×320 logical canvas upscaled in CSS; wiggle rendering is
  per-frame stamping. On low-end WebView, cap the canvas to 320×320 defaults and
  avoid `maxColors` 256 for GIF (128 default is already chosen).

## 8. Versioning, signing, release

- Source of truth: `package.json` `version` (currently `0.1.0`).
  Mirror to `android/app/build.gradle`: `versionName "0.1.0"`, `versionCode N`
  (monotonically increasing integer; e.g. `major*10000 + minor*100 + patch`, or a
  CI build number for each upload). Add a small `scripts/sync-android-version.mjs`
  or a Gradle task that reads the version from a generated file.
- Generate an upload keystore once (keep **out of git**; `.gitignore` it):

  ```bash
  keytool -genkeypair -v -keystore jigglepaint-upload.jks \
    -alias jigglepaint -keyalg RSA -keysize 2048 -validity 10000
  ```

  Store `jigglepaint-upload.jks` + passwords in the password manager and in CI
  secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`); reference them in `build.gradle`
  signing config (never commit plaintext).
- Enable **Play App Signing** on first upload; keep the upload key for future
  releases. Tag releases in git (`v0.1.0`) and attach the `.aab`.
- Build: `npm run android:release` → `android/app/build/outputs/bundle/release/app-release.aab`.
- Release tracks: internal testing → closed testing (new personal Play developer
  accounts must run a closed test with ≥12 testers for 14 days before production —
  plan this time into the schedule) → production staged rollout (10% → 50% → 100%).
- Play checklist before first submission: privacy policy URL (static page is fine —
  app stores data locally, no accounts), Data safety form (declare "no data
  collected/shared"; note local-only processing), app access (no login), ads (no),
  content rating (IARC), target audience, target API level (Play requires a recent
  API each year — use latest at submission), 64-bit + ARM support (Capacitor default),
  APK/AAB size check (expect < 20 MB), screenshots/feature graphic, store listing
  text, and a "what's new" note.

## 9. CI pipeline sketch (GitHub Actions)

```yaml
name: android-release
on:
  push:
    tags: ['v*']
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: 21 }
      - uses: android-actions/setup-android@v3
      - run: npm ci
      - run: npm test                         # unit tests
      - run: npx playwright install --with-deps chromium
      - run: npm run test:e2e                 # web E2E gate before packaging
      - run: npm run cap:prepare
      - run: npx cap sync android
      - name: Restore upload keystore
        run: echo "$ANDROID_KEYSTORE_BASE64" | base64 -d > android/jigglepaint-upload.jks
        env: { ANDROID_KEYSTORE_BASE64: '${{ secrets.ANDROID_KEYSTORE_BASE64 }}' }
      - run: cd android && ./gradlew bundleRelease
        env:
          ANDROID_KEYSTORE_PASSWORD: ${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          ANDROID_KEY_ALIAS: ${{ secrets.ANDROID_KEY_ALIAS }}
          ANDROID_KEY_PASSWORD: ${{ secrets.ANDROID_KEY_PASSWORD }}
      - uses: actions/upload-artifact@v4
        with:
          name: jigglepaint-aab
          path: android/app/build/outputs/bundle/release/app-release.aab
```

Optionally add `npx cap run android` emulator smoke tests later (emulators are
slow/flaky; the web Playwright suite already covers rendering/export logic, so the
native gate mainly needs to verify boot + one export + share on a real device or a
single emulator API level).

## 10. Milestones and estimates

| Milestone | Work | Estimate | Depends on |
|---|---|---|---|
| M0 PWA baseline | manifest/SW/icons verified, offline + install test on Android Chrome | 0.5 day | web app feature-complete |
| M1 Capacitor shell boots | tooling, `cap-prepare` staging script, config, `add android`, adaptive icons/splash, app boots offline, SW disabled natively | 0.5–1 day | M0 |
| M2 Native save/share | Filesystem+Share flow for GIF/PNG/WebM, share-sheet test on 2+ devices, cache cleanup, duration caps | 1–2 days | M1 |
| M3 Native UX polish | haptics (stroke/undo/export success, throttled), status bar/safe areas/edge-to-edge, back button, keep-awake during export | 1 day | M1 |
| M4 Video robustness | device matrix for MediaRecorder/mp4, background/visibility guard, memory caps, share-compat messaging | 1–2 days | M2, M3 |
| M5 Signing + store listing | keystore, Play Console setup, listing assets, closed testing track | 1 day + review time | M2 |
| M6 CI release pipeline | workflow above, secrets, tagged artifacts | 0.5–1 day | M5 |
| M7 Play review & rollout | closed test 14 days (new accounts), production approval, staged rollout | 1–2 weeks external | M5 |

Engineering total: **~5–8 days**, plus 1–2 weeks of Play testing/review. The 14-day
closed-testing requirement (new personal accounts) is the long pole — start it as
soon as M1/M2 builds are shareable.

## 11. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| WebView MediaRecorder missing/limited on some devices | medium | video export broken there | capability detection (already); keep GIF/PNG fully functional; default dialog to GIF; re-test on multiple OEMs |
| WebM not accepted by social apps | high | "share video" feels broken | prefer MP4 when available; label WebM; future MediaStore/transcode plugin |
| OOM on large GIF/video on low-end devices | medium | crash during export | cap duration/scale/maxColors on Android; OffscreenCanvas + worker transfers; test a 2 GB low-end device |
| Export truncated when app backgrounded/locked | medium | corrupt video | visibility guard + keep-awake + foreground-only copy |
| Stale service worker caches old assets inside APK | medium | white screen after update | disable SW registration in native shell |
| localStorage autosave evicted | medium | lost drawing | project JSON export/import already exists; consider Preferences migration |
| Play policy / target API changes | medium | release blocked | keep targetSdk current, privacy policy + data-safety ready, no tracking SDKs |
| Adaptive icon/splash mismatch | low | looks unpolished | generate via `@capacitor/assets`, test dark theme and various launchers |
| Font-scale/display-size breaks toolbar | medium | unusable on some devices | on-device re-run of mobile E2E thresholds; use flexible layout |
| Key/keystore handling mistakes | low | cannot update app | Play App Signing; upload key in password manager + CI secrets; document rotation |

## 12. On-device test checklist (M2/M3 gate)

1. Fresh install → boot offline (airplane mode) → draw with finger, stylus, and two fingers (no zoom/scroll).
2. Palette 18 colors, 8 brushes, undo/redo, play/pause, wiggle/speed sliders.
3. Export PNG via dialog → share to Gmail/Photos → opens correctly.
4. Export GIF (default 24 frames 640×640) → share to Messages → animates.
5. Export video (2 s) → share; note container/codec; playback inside Android Photos.
6. Rotate device mid-drawing → drawing survives; export dialog closes correctly on back button.
7. Screen lock / background during video export → warning shown; no corrupt share.
8. Font size 200% + display size largest → toolbar still reachable, 44px targets.
9. Airplane mode → all features work (no network dependency).
10. Update install over previous version → autosaved drawing intact, app not stale.
11. Low-end device (≤3 GB RAM) → 320×320 canvas drawing at 30+ fps, GIF export completes.
12. Dark theme / notification shade edge-to-edge overlap check.

## 13. Open decisions (need product owner)

- Final `appId` (`art.jigglepaint.app` assumed) and Play developer account ownership.
- Whether "save to Gallery" is required at launch (adds `@capacitor-community/media`
  or a custom native module) or the share sheet is enough.
- Native video transcoding to MP4 for social sharing — defer until user feedback.
- Whether the Android project lives in this repo (`android/` folder, gitignored build
  outputs) or a separate repo — in-repo is simplest for a single-maintainer project.
- iOS wrapper: Capacitor makes this mostly the same work later; do not block Android
  on it.
