/**
 * Service worker for the installable website (not used inside the mobile
 * app, which carries its own files). The build writes it to dist/sw.js with
 * its cache name filled in (vite.config.ts); it is plain JavaScript, outside
 * the TypeScript build. It lets an installed Sown open and play
 * against the computer with no connection, without ever serving a stale game:
 *
 * - Built files under /assets/ have a content hash in their name and never
 *   change, so they are served from the cache once fetched (cache first).
 * - Everything else from this site (the page, the manifest, icons) is fetched
 *   from the network first, and the cache is only the fallback when offline.
 * - Requests to other sites (Supabase, Turnstile, analytics) are left alone.
 *
 * CACHE is replaced at build time with a name tied to the build's files
 * (deploy/serviceWorker.ts), so each deploy throws the previous build's
 * cached files away. The placeholder name below never reaches a deployed site.
 */
const CACHE = 'sown-dev';

/** Takes over open pages as soon as this worker activates, after deleting old caches. */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

/** Activates a new worker straight away instead of waiting for every tab to close. */
self.addEventListener('install', () => self.skipWaiting());

/** Answers same-site GET requests as described above. */
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(url.pathname.includes('/assets/') ? cacheFirst(request) : networkFirst(request));
});

/** Serves from the cache, else fetches and keeps a copy. */
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
  return response;
}

/** Fetches and keeps a copy; when the network fails, serves the last copy (the page for any navigation). */
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const page = await caches.match(new URL('./', self.registration.scope).href);
      if (page) return page;
    }
    throw err;
  }
}
