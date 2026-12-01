const CACHE_NAME = 'alphazone-v23';
const ASSETS_TO_CACHE = [
  'https://cdn.jsdelivr.net/npm/remixicon@3.5.0/fonts/remixicon.css',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    }).catch(err => console.log('Service Worker Install Error:', err))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.filter(name => name !== CACHE_NAME).map(name => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;
  // Ignore external API calls
  if (
    url.includes('script.google.com') ||
    url.includes('googleusercontent.com') ||
    url.includes('yahoo.com') ||
    url.includes('generativelanguage.googleapis.com') ||
    url.includes('api.openai.com') ||
    url.includes('finnhub.io') ||
    url.includes('discord.com') ||
    url.includes('vercel.com')
  ) {
    return;
  }

  // Network-First for same-origin app shell (.html, .css, .js) so updates appear immediately
  const isSameOrigin = url.startsWith(self.location.origin);
  if (isSameOrigin && event.request.method === 'GET') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Stale-While-Revalidate for external CDN assets
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, networkResponse.clone()));
          }
        }).catch(() => {});
        return cachedResponse;
      }
      return fetch(event.request);
    })
  );
});
