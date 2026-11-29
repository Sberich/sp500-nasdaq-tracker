const CACHE_NAME = '2b1m-pwa-v3';
const SHELL_ASSETS = [
  '/2B1M/',
  '/2B1M/index.html',
  '/2B1M/favicon.svg',
  '/2B1M/icon-192.png',
  '/2B1M/icon-512.png',
  '/2B1M/apple-touch-icon.png',
  '/2B1M/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => null))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

async function pruneOldHashedAssets(htmlText) {
  try {
    const activePaths = new Set();
    const matches = htmlText.match(/\/2B1M\/assets\/[^"'`\s>]+/g) || [];
    matches.forEach((p) => activePaths.add(p));
    if (!activePaths.size) return;

    const cache = await caches.open(CACHE_NAME);
    const requests = await cache.keys();
    await Promise.all(
      requests.map((req) => {
        const p = new URL(req.url).pathname;
        if (p.startsWith('/2B1M/assets/') && !activePaths.has(p)) {
          return cache.delete(req);
        }
        return Promise.resolve(false);
      })
    );
  } catch {
    // ignore cleanup failures
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/2B1M/')) return;

  // Cache-first for immutable hashed bundle assets (/2B1M/assets/*)
  if (url.pathname.startsWith('/2B1M/assets/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-first for HTML shell & non-hashed files so new deploys apply immediately
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          const isHtmlNav =
            event.request.mode === 'navigate' ||
            url.pathname === '/2B1M/' ||
            url.pathname === '/2B1M/index.html';
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          if (isHtmlNav) {
            res.clone().text().then(pruneOldHashedAssets).catch(() => null);
          }
        }
        return res;
      })
      .catch(() =>
        caches.match(event.request, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            return caches.match('/2B1M/index.html', { ignoreSearch: true });
          }
          return undefined;
        })
      )
  );
});
