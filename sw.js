// Siempre intenta primero internet (así los cambios llegan al instante); la copia guardada solo sirve sin conexión.
// Las llamadas al servidor (Google Apps Script) son de otro origen y este archivo NO las toca ni las guarda.
const CACHE = 'bridigi-remesas-v15';
const BASE = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'logo.svg', 'manifest.webmanifest', 'icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copia = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(req, copia))); }
    return res;
  }).catch(async () => (await caches.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && await caches.match('index.html')) || Response.error()));
});
