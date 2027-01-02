/* Haggle Progressive Web App Service Worker */
const CACHE_VERSION = 'haggle-shell-v10';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/css/styles.css?v=27',
  '/css/travel.css?v=5',
  '/js/invite.js',
  '/js/photo-url.js',
  '/css/mobile.css?v=1',
  '/js/app.js?v=31',
  '/js/pwa.js',
  '/images/haggle-icon.png',
  '/images/pwa-192x192.png',
  '/images/pwa-512x512.png',
  '/images/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('haggle-shell-') && key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Only handle same-origin GET requests; never cache API responses or auth endpoints
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/downloads/')) return;

  const isHtml = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  const isCodeOrManifest = /\.(?:js|mjs|css|webmanifest)$/i.test(url.pathname) || req.destination === 'script' || req.destination === 'style';

  // HTML navigations, JS, CSS, and manifest: network-first with cached fallback for offline use
  if (isHtml || isCodeOrManifest) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && (isCodeOrManifest || url.pathname === '/' || url.pathname === '/index.html') && !url.searchParams.has('token')) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => {
          if (cached) return cached;
          return isHtml ? caches.match('/index.html').then(shell => shell || caches.match('/')) : Response.error();
        }))
    );
    return;
  }

  // Static media assets (images, icons, fonts): stale-while-revalidate
  if (!['image', 'font'].includes(req.destination)) return;
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
