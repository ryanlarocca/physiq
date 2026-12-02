// Physiq 2.0 moved from /physiq/v2/ to /physiq/. This replaces the old /v2/ service worker: it clears the
// /v2/ caches, unregisters itself and sends any open /v2/ window to the main address.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('physiq-v2-')) await caches.delete(key); // only the old /v2/ caches; the main app uses physiq-<version>
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(new URL('../', self.registration.scope).href);
  })());
});
