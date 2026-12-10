// Physiq 2.0 service worker. Bump VERSION on every deploy: Settings shows it and a new value is what
// makes phones pick up the new files.
const VERSION = '2.0.22';
const CACHE = `physiq-${VERSION}`; // never 'physiq-v2-…': that prefix belonged to the old /v2/ address
const PRECACHE = [
  './', './index.html', './manifest.json', './css/app.css', './css/food.css', './css/gym.css', './css/progress.css',
  './vendor/supabase.js', './icons/icon-192.png', './icons/icon-512.png',
  './js/main.js', './js/config.js', './js/auth.js', './js/store.js', './js/ui.js', './js/api.js',
  './js/lib/dates.js', './js/lib/week.js', './js/lib/fast.js', './js/lib/nutrition.js', './js/lib/food-draft.js', './js/lib/recorder.js',
  './js/lib/gym.js', './js/lib/trend.js', './js/lib/chart.js', './js/lib/report.js', './js/lib/checkin.js',
  './js/views/today.js', './js/views/settings.js', './js/views/food.js', './js/views/addfood.js', './js/views/food-edit.js',
  './js/views/gym.js', './js/views/progress.js', './js/views/progress-exercises.js', './js/views/checkin.js',
];
const HTML_TIMEOUT_MS = 2500;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' skips the browser's HTTP cache so a new version never precaches old files.
    await Promise.all(PRECACHE.map(async (url) => {
      const res = await fetch(new Request(url, { cache: 'reload' }));
      if (res.ok) await cache.put(url, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    let fromOldApp = false;
    for (const key of await caches.keys()) {
      if (key.startsWith('physiq-') && key !== CACHE) {
        if (/^physiq-v\d+$/.test(key)) fromOldApp = true; // the first app's caches (physiq-v11, physiq-v12)
        await caches.delete(key);
      }
    }
    await self.clients.claim();
    // The first app's page has no code to switch itself over: reload its windows so they open 2.0 now.
    if (fromOldApp) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'version' && event.source) event.source.postMessage({ type: 'version', version: VERSION });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never touch writes
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch Supabase, the AI server or anything cross-origin

  // The old /v2/ address (2.0's home before it moved here): send it to the main address.
  const scopePath = new URL(self.registration.scope).pathname;
  if (req.mode === 'navigate' && url.pathname.startsWith(`${scopePath}v2/`)) {
    event.respondWith(Response.redirect(self.registration.scope + url.hash, 302));
    return;
  }
  const isHtml = req.mode === 'navigate' || req.destination === 'document';
  event.respondWith(isHtml ? htmlNetworkFirst(req) : cacheFirst(req));
});

async function htmlNetworkFirst(req) {
  const cache = await caches.open(CACHE);
  const fallback = async () => (await cache.match(req, { ignoreSearch: true })) || (await cache.match('./index.html')) || Response.error();
  try {
    const net = await Promise.race([
      fetch(req),
      new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), HTML_TIMEOUT_MS)),
    ]);
    if (net.ok) cache.put(req, net.clone());
    return net;
  } catch {
    return fallback();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const net = await fetch(req);
  if (net.ok) cache.put(req, net.clone());
  return net;
}
