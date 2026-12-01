// Service Worker for instant loading on repeat visits
// CACHE_VERSION is stamped at build time by vite.config.ts swVersionPlugin.
const CACHE_VERSION = '__BUILD_TIME__';
const CACHE_NAME = `roadmap-${CACHE_VERSION}`;

// No file but the app itself is a page, so one is a filter's, and would be served
// from the cache after the filter had stopped.
const isPage = (response) => (response.headers.get('Content-Type') || '').startsWith('text/html');

// Install: skip waiting to activate immediately
self.addEventListener('install', () => {
  self.skipWaiting();
});

// Listen for skip-waiting message from sw-register.js
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Activate: clean ALL old caches, take control immediately
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Fetch handler
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Skip non-GET requests, and any that ask for the network (sw-register.js reads
  // the live HTML that way; an answer from this cache would be the tab's own build)
  if (request.method !== 'GET' || request.cache === 'no-store') return;

  // Skip Firebase/API requests — always go to network.
  // `/api/` covers the same-origin data proxy (/api/db/*, /api/proxy): those
  // are live reads/writes and must NEVER be cached, or clients get frozen
  // snapshots that only a hard-refresh-with-cache-clear can dislodge. The
  // proxy already sends Cache-Control: no-store, but the Cache API ignores
  // that, so the exclusion has to live here.
  const url = request.url;
  const path = new URL(url).pathname;
  if (path.startsWith('/api/') ||
      url.includes('firebaseio.com') ||
      url.includes('googleapis.com') ||
      url.includes('firebase')) {
    return;
  }

  // Navigation requests (HTML): network-first, cache fallback for offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Cache the fresh HTML for offline fallback, if it is the app: a network
          // filter or a sign-in page can answer in its place
          if (response.ok && !response.redirected) {
            const clone = response.clone();
            event.waitUntil(
              clone.clone().text().then((html) =>
                html.includes('id="root"') ? caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)) : undefined
              )
            );
          }
          return response;
        })
        // Offline: try the exact URL, then fall back to the app shell. Use
        // ignoreSearch so a shell first cached under a query string (e.g. /?utm=x)
        // still satisfies a later offline navigation to a different/no query.
        .catch(() => caches.match(request).then((r) => r || caches.match('/', { ignoreSearch: true })))
    );
    return;
  }

  // Hashed assets (/assets/*): network-first with cache fallback.
  // This prevents stale HTML from loading 404'd old assets.
  if (url.includes('/assets/')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // As a failed request it can be made again. Safari keeps a script
          // answered by a page as broken until the next reload.
          if (response.ok && isPage(response)) return Response.error();
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          // If asset 404s, clear all caches and tell clients to reload
          if (response.status === 404) {
            caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))));
            self.clients.matchAll().then((clients) => {
              clients.forEach((client) => client.postMessage({ type: 'CACHE_BUSTED' }));
            });
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Other static assets (images, fonts): cache-first for speed
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok && !isPage(response)) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});
