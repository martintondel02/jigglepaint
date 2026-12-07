/**
 * JigglePaint service worker.
 *
 * Strategy: network-first for same-origin GET requests (so development and
 * updates are never stale), with a cache fallback for offline use. The app
 * shell is pre-cached on install; exporters are cached opportunistically.
 */
const CACHE_NAME = 'jigglepaint-v1';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/app.js',
  './src/ui.js',
  './src/input.js',
  './src/storage.js',
  './src/engine/project.js',
  './src/engine/color.js',
  './src/engine/brushes.js',
  './src/engine/renderer.js',
  './src/engine/history.js',
  './src/engine/geometry.js',
  './src/engine/noise.js',
  './src/export/gif.js',
  './src/export/gif-core.js',
  './src/export/gif-worker.js',
  './src/export/video.js',
  './src/export/png.js',
  './src/export/filename.js',
  './src/vendor/gifenc.esm.js',
  './assets/fonts/silkscreen-400.woff2',
  './assets/fonts/silkscreen-700.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        APP_SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' }))),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match('./index.html');
          if (shell) return shell;
        }
        return new Response('Offline and not cached', {
          status: 503,
          statusText: 'Offline',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })(),
  );
});
