const CACHE = 'prod-tracker-v1';
const ASSETS = [
  './',
  './index.html',
  './assets/style.css',
  './assets/manifest.json',
  './assets/icon.svg',
  './src/app.js',
  './src/firebaseConfig.js',
  './src/firebase.js',
  './src/utils.js',
  './src/db.js',
  './src/ui.js',
  './src/tracker.js',
  './src/stats.js',
  './src/settings.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Don't cache Firebase network calls
  if (url.hostname.includes('googleapis.com') || url.hostname.includes('gstatic.com')) {
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => cached);
    })
  );
});
