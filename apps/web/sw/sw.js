/* eslint-env serviceworker */
/*
 * Service worker for the association portal. Plain JS, no build step of its own:
 * the Vite plugin in `vite/sw-plugin.ts` fills in PRECACHE and BUILD and emits
 * this file as `/sw.js`. Design notes: docs/frontend-architecture.md "PWA".
 *
 * What it caches, and nothing else:
 *   - the app shell (index.html + entry bundle), so the app opens offline;
 *   - /assets/* (content-hashed, immutable), cache-first;
 *   - /api GET responses the page explicitly opts in with `X-Offline-Cache: 1`
 *     (the agenda, the signed-in user, own QR tickets), network-first with a
 *     cached fallback. Every other API response is never stored.
 * Cached data belongs to one person on one device: the page deletes the data
 * cache on logout and on any change of tenant or member (lib/pwa.ts).
 */
const PRECACHE = /*__PRECACHE__*/ [];
const BUILD = /*__BUILD__*/ 'dev';

const SHELL_CACHE = `shell-${BUILD}`;
const ASSET_CACHE = 'assets-v1';
const DATA_CACHE = 'data-v1';

const SHELL_URL = '/index.html';
const DATA_MAX_ENTRIES = 80;
/** On a bad connection a saved copy beats a spinner; after this the cache answers. */
const DATA_NETWORK_TIMEOUT_MS = 3500;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll([SHELL_URL, ...PRECACHE])),
  );
  // No skipWaiting here: a new version waits until the person taps "Refresh",
  // so a page is never swapped under someone filling in a form.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith('shell-') && n !== SHELL_CACHE).map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const api = url.pathname.startsWith('/api/') || url.pathname.startsWith('/provisioning');

  if (request.mode === 'navigate') {
    // Downloads and redirects that happen to be navigations (an .ics, a file) are not the app.
    if (!api) event.respondWith(navigate(request));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (api && request.headers.get('x-offline-cache') === '1') {
    event.respondWith(networkFirstWithFallback(event, request));
  }
  // Anything else goes straight to the network.
});

async function navigate(request) {
  try {
    return await fetch(request);
  } catch {
    const shell = await caches.match(SHELL_URL);
    return shell || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = (await cache.match(request)) || (await caches.match(request));
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone()).catch(() => undefined);
  return response;
}

function isStorable(response) {
  if (!response.ok || response.status !== 200) return false;
  return !/no-store/i.test(response.headers.get('cache-control') || '');
}

async function networkFirstWithFallback(event, request) {
  const cache = await caches.open(DATA_CACHE);
  // The opt-in header is not part of the cache key.
  const key = new Request(request.url, { method: 'GET' });

  const network = fetch(request).then(async (response) => {
    if (isStorable(response)) {
      await cache.put(key, response.clone());
      await trim(cache);
    }
    return response;
  });

  const cached = await cache.match(key);
  if (!cached) return network;

  // Wait for the network, but only so long: then the saved copy answers while the
  // request carries on in the background and refreshes the cache.
  event.waitUntil(network.catch(() => undefined));
  const timeout = new Promise((resolve) => setTimeout(resolve, DATA_NETWORK_TIMEOUT_MS, 'timeout'));
  try {
    const winner = await Promise.race([network, timeout]);
    if (winner !== 'timeout') return winner;
  } catch {
    // offline: fall through to the saved copy
  }
  return fromCache(cached);
}

/** Same body, plus a header so the app can tell a saved copy from a live answer. */
function fromCache(response) {
  const headers = new Headers(response.headers);
  headers.set('x-sw-source', 'cache');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function trim(cache) {
  const keys = await cache.keys();
  const excess = keys.length - DATA_MAX_ENTRIES;
  for (let i = 0; i < excess; i += 1) await cache.delete(keys[i]);
}
