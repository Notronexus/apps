const V = 'pdf-reader-v2', SHARE = 'pdf-reader-teilen';
const FILES = ['./', './index.html', './style.css', './app.js', './worker.js', './engine.js', './manifest.json', './icon-192.png', './icon-512.png', './lib/mupdf.js', './lib/mupdf-wasm.js', './lib/mupdf-wasm.wasm'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
// Nur eigene Caches löschen: auf der Domain liegen noch andere Apps
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('pdf-reader-v') && n !== V).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.pathname.endsWith('/teilen')) {
    e.respondWith((async () => {
      const f = (await e.request.formData()).get('pdf');
      if (f) await (await caches.open(SHARE)).put('./geteilt', new Response(f, { headers: { 'x-name': encodeURIComponent(f.name || 'Geteilt.pdf') } }));
      return Response.redirect('./index.html?geteilt=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
