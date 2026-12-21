// Service worker: offline app shell + last-seen feed.
// Strategy: network first (always fresh when online), cache fallback (works offline).
// Bump VERSION when the list of shell files changes.
const VERSION = 'v4';
const CACHE = `xyznews-${VERSION}`;
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/feed.js',
  'js/rank.js',
  'js/refresh.js',
  'js/store.js',
  'js/ui.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('xyznews-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // never touch other sites (incl. api.github.com)
  // Store without the query string so cache-busted feed URLs share one cache entry.
  const key = url.origin + url.pathname;
  event.respondWith(
    // cache: 'no-cache' revalidates with the server every time (cheap 304s), so a new deploy is never
    // mixed with stale files from the browser's HTTP cache.
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(key, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') return caches.match('index.html', { ignoreSearch: true });
        return Response.error();
      }),
  );
});
