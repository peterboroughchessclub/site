/**
 * Makes the app work without a connection. The browser runs this script beside the pages,
 * and every request they make passes through it.
 *
 * The build puts the list of files in place of __FILES__ (see plugin.ts). Each is stored
 * with a hash of its contents, so that a new version of the app downloads only the files
 * that changed. A new version of this script waits until all pages of the old one are
 * closed, or until someone presses Reload; until then they keep the files they were built with.
 */
const FILES = __FILES__;
const CACHE = 'scoresheet-files';

const scope = self.registration.scope;
const byUrl = new Map(FILES.map((file) => [new URL(file.path, scope).href, file]));
const keyOf = ({ path, hash }) => new URL(`${path}?v=${hash}`, scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.all(FILES.filter((file) => file.core).map(store)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(removeOldFiles().then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  // Every screen is the same page: the address is read by the app itself.
  const url = request.mode === 'navigate' ? new URL('index.html', scope).href : request.url;
  const file = byUrl.get(url);
  if (file) event.respondWith(answer(file, request));
});

/** Lets the page find out what there is to download, and change to a new version at once. */
self.addEventListener('message', (event) => {
  if (event.data === 'activate') event.waitUntil(self.skipWaiting());
  if (event.data === 'files') {
    event.ports[0].postMessage(FILES.map((file) => ({ ...file, key: keyOf(file) })));
  }
});

async function answer(file, request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(keyOf(file))) ?? (await fetchAndStore(file, request));
}

async function store(file) {
  const cache = await caches.open(CACHE);
  if (await cache.match(keyOf(file))) return;
  // `reload` skips the browser's own cache, which may hold an older version.
  const request = new Request(new URL(file.path, scope).href, { cache: 'reload' });
  const response = await fetchAndStore(file, request);
  if (!response.ok) throw new Error(`${file.path}: HTTP ${response.status}`);
}

async function fetchAndStore(file, request) {
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(CACHE);
    // A response can be read only once, so the copy goes into the cache.
    await cache.put(keyOf(file), response.clone()).catch(() => undefined);
  }
  return response;
}

async function removeOldFiles() {
  const cache = await caches.open(CACHE);
  const current = new Set(FILES.map(keyOf));
  const stored = await cache.keys();
  await Promise.all(stored.filter(({ url }) => !current.has(url)).map((old) => cache.delete(old)));
}
