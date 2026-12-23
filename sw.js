/**
 * Lightweight offline Service Worker for Cyber-shot PWA.
 * Caches app shell, DSP engine, presets, VCR OSD Mono font, and icons so
 * Cyber-shot launches offline on iOS & Android Home Screen with zero signal.
 */

const CACHE_NAME = 'cybershot-pwa-v1-1-4';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './src/app.js',
  './src/presets.js',
  './src/filterEngine.js',
  './src/audio.js',
  './fonts/VCR_OSD_MONO_1.001.ttf',
  './assets/icon.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('__local_media')) return;

  // Network-first for HTML/JS/CSS so updates arrive promptly; fallback to cache offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
