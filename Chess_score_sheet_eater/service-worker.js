/**
 * Makes the app work without a connection. The browser runs this script beside the pages,
 * and every request they make passes through it.
 *
 * The build puts the list of files in place of __FILES__ (see plugin.ts). Each is stored
 * with a hash of its contents, so that a new version of the app downloads only the files
 * that changed. A new version of this script waits until all pages of the old one are
 * closed, or until someone presses Reload; until then they keep the files they were built with.
 */
const FILES = [{"path":"favicon.svg","hash":"82c709c09fc6","size":226,"core":true},{"path":"index.html","hash":"c843144cbaed","size":865,"core":true},{"path":"licences.txt","hash":"a03a68a3d69b","size":20697,"core":false},{"path":"manifest.webmanifest","hash":"ee20f766e060","size":560,"core":true},{"path":"assets/index-BTyiA0TK.js","hash":"bbf940d59df1","size":489655,"core":true},{"path":"assets/index-C18gVBPC.css","hash":"9405382519b7","size":24204,"core":true},{"path":"assets/names.worker-CUxc7YmX.js","hash":"ba1ddc9bc8bf","size":80412,"core":false},{"path":"assets/ort-wasm-simd-threaded-qh98TCA_.wasm","hash":"4b884c203b0f","size":14848852,"core":false},{"path":"assets/read.worker-4tlJwFl8.js","hash":"1c08e0eb0f02","size":76280,"core":false},{"path":"assets/reconstruct.worker-3GlkM3G0.js","hash":"e9213b7dbd2b","size":28231,"core":false},{"path":"assets/scoresheet.worker-DVlSe_o0.js","hash":"7129145af37b","size":15608565,"core":false},{"path":"engines/COPYING.txt","hash":"8ceb4b9ee5ad","size":35147,"core":false},{"path":"engines/stockfish-19-lite-single.js","hash":"2ecba87750dc","size":28360,"core":false},{"path":"engines/stockfish-19-lite-single.wasm","hash":"ee4f115bdb2d","size":1845971,"core":false},{"path":"icons/icon-192.png","hash":"7a53a39756f4","size":1492,"core":true},{"path":"icons/icon-512.png","hash":"155f0ed837fd","size":4538,"core":false},{"path":"reader/reader.onnx","hash":"bd4504c6731a","size":2570356,"core":false}];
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
