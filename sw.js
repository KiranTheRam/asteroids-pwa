// App-shell service worker: precache everything, serve cache-first => fully offline.
const CACHE_VERSION = 'asteroids-v24';

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './src/main.js',
  './src/game.js',
  './src/entities.js',
  './src/render.js',
  './src/input.js',
  './src/audio.js',
  './src/config.js',
  './src/storage.js',
  './src/settings.js',
  './src/settings-ui.js',
  './src/dialog.js',
  './src/planet.js',
  './src/planet-gl.js',
  './src/planet-hud.js',
  './src/planet-mesh.js',
  './src/sphere.js',
  './src/upgrades-ui.js',
  './src/gamepad.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    // cache: 'reload' skips the HTTP cache, which could otherwise hand back old
    // modules and freeze a mix of two builds into this version.
    caches.open(CACHE_VERSION)
      .then((c) => c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  e.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          // runtime-cache same-origin GETs so updates land offline next time
          if (res && res.ok && new URL(req.url).origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        // Only pages fall back to the shell; HTML is no answer for a script.
        .catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()));
    })
  );
});
