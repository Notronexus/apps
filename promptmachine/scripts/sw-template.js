// Service Worker der Promptmachine – wird von scripts/copy-web.mjs nach web/sw.js geschrieben.
// Version und Dateiliste setzt das Build-Skript ein. Jede neue Version bekommt einen
// eigenen Zwischenspeicher, der alte wird danach gelöscht.
// Deine Prompts liegen NICHT hier, sondern im Browser-Speicher (localStorage) – sie bleiben bei Updates erhalten.

const CACHE = 'promptmachine-__VERSION__';
const PRECACHE = __PRECACHE__;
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
