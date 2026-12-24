// Service Worker der Promptmachine – wird von scripts/copy-web.mjs nach web/sw.js geschrieben.
// Version und Dateiliste setzt das Build-Skript ein. Jede neue Version bekommt einen
// eigenen Zwischenspeicher, der alte wird danach gelöscht.
// Deine Prompts liegen NICHT hier, sondern im Browser-Speicher (localStorage) – sie bleiben bei Updates erhalten.

const CACHE = 'promptmachine-acb81021866e';
const PRECACHE = [
  "./",
  "_next/static/8zggZl0A9HRF_WpBWU-lW/_buildManifest.js",
  "_next/static/8zggZl0A9HRF_WpBWU-lW/_ssgManifest.js",
  "_next/static/chunks/139.7a5a8e93a21948c1.js",
  "_next/static/chunks/255-1c842753925c8d7f.js",
  "_next/static/chunks/309-bb26e691b064462b.js",
  "_next/static/chunks/4bd1b696-c023c6e3521b1417.js",
  "_next/static/chunks/646.f342b7cffc01feb0.js",
  "_next/static/chunks/app/_not-found/page-edd219cedc1057fe.js",
  "_next/static/chunks/app/layout-492b9157be1f1ef0.js",
  "_next/static/chunks/app/page-e4311c189f6503b1.js",
  "_next/static/chunks/framework-4e51298db41fcfd4.js",
  "_next/static/chunks/main-77f3160dcac7ed35.js",
  "_next/static/chunks/main-app-63e12c15411b38e9.js",
  "_next/static/chunks/pages/_app-82835f42865034fa.js",
  "_next/static/chunks/pages/_error-013f4188946cdd04.js",
  "_next/static/chunks/polyfills-42372ed130431b0a.js",
  "_next/static/chunks/webpack-fa8352295bfb24cd.js",
  "_next/static/css/483eae3ea9141d94.css",
  "_next/static/media/247f518b374dfebf-s.woff2",
  "_next/static/media/36966cca54120369-s.p.woff2",
  "_next/static/media/586e57b3d60ee73a-s.p.woff2",
  "_next/static/media/5d8150c9c1980af3-s.woff2",
  "_next/static/media/67d05234e2c78330-s.woff2",
  "_next/static/media/ab9845246b4c52db-s.woff2",
  "_next/static/media/b7387a63dd068245-s.woff2",
  "_next/static/media/cf0b9ca3797ca3ed-s.woff2",
  "_next/static/media/df744196b66eb53f-s.woff2",
  "_next/static/media/e1aab0933260df4d-s.woff2",
  "favicon.ico",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "manifest.webmanifest"
];
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((path) => new URL(path, self.registration.scope))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith('promptmachine-') && key !== CACHE).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Seite selbst: zuerst aus dem Netz (damit Updates sofort ankommen), offline oder bei
// schlechtem Netz nach 3 Sekunden aus dem Zwischenspeicher.
const networkFirst = async (request) => {
  const cache = await caches.open(CACHE);
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NETWORK_TIMEOUT_MS)),
    ]);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request, { ignoreSearch: true }))
      || (await cache.match(new URL('./', self.registration.scope)))
      || Response.error();
  }
};

// Skripte, Styles, Schriften, Bilder: Dateinamen ändern sich bei jeder Version, daher
// zuerst aus dem Zwischenspeicher.
const cacheFirst = async (request) => {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;

  event.respondWith(request.mode === 'navigate' ? networkFirst(request) : cacheFirst(request));
});
