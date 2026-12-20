// Service worker: rende l'app installabile e utilizzabile anche offline.
const CACHE = 'studio-live-v21';
const ASSETS = [
  './', 'index.html', 'immagini.html', 'css/style.css', 'manifest.webmanifest',
  'js/app.js', 'js/audio.js', 'js/network.js', 'js/layout.js', 'js/compositor.js', 'js/editor.js', 'js/media.js', 'js/output.js', 'js/sources.js', 'js/filestore.js',
  'sport/sport.css', 'sport/index.js', 'sport/replay.js', 'sport/volley-model.js', 'sport/volley-stats.js',
  'sport/volley-ui.js', 'sport/report.js', 'sport/xlsx.js', 'sport/graphics.js', 'sport/archive.js', 'sport/archive-ui.js',
  'overlays/builtin.js', 'remote/host.js', 'remote/external.js', 'remote/relaycheck.js', 'remote/libs.js', 'remote/phone.html', 'remote/phone.js', 'remote/phone.css',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Rete prima (per ricevere subito gli aggiornamenti), cache se offline.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // I video (richieste a pezzi, «Range») vanno direttamente in rete, senza cache.
  if (req.headers.has('range') || /\.mp4$/i.test(new URL(req.url).pathname)) return;
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req).then(r => r || caches.match('index.html'))),
  );
});
