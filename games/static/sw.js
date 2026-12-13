/* Games-origin service worker for the Offline Game Vault (PRF-005).
 * Files of games the player saved are kept in the 'vault' cache. Requests go to the network first so
 * players always get the newest build when online, and fall back to the saved copy when offline. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(fetch(req).catch(async () => (await caches.match(req, { ignoreSearch: true })) || new Response('Not saved for offline play', { status: 504 })));
});
