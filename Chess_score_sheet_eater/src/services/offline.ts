/** The page's side of offline/service-worker.js. That exists only in a finished build. */

interface OfflineFile {
  readonly path: string;
  readonly size: number;
  /** Where it is kept in the cache. */
  readonly key: string;
}

type Use = () => void;
let newVersion: Use | null = null;
const listeners = new Set<(use: Use) => void>();

/** Calls back once a newer version has been downloaded, with a function that changes to it. */
export function onNewVersion(listener: (use: Use) => void): () => void {
  listeners.add(listener);
  if (newVersion) listener(newVersion);
  return () => listeners.delete(listener);
}

function announce(use: Use): void {
  newVersion = use;
  listeners.forEach((listener) => listener(use));
}

function watchForNewVersion(registration: ServiceWorkerRegistration): void {
  const { serviceWorker } = navigator;
  // On the first visit there is no older version to replace.
  if (!serviceWorker.controller) return;
  let wanted = false;
  const check = () => {
    const { waiting } = registration;
    if (!waiting) return;
    announce(() => {
      wanted = true;
      waiting.postMessage('activate');
    });
  };
  check();
  registration.addEventListener('updatefound', () => {
    registration.installing?.addEventListener('statechange', check);
  });
  serviceWorker.addEventListener('controllerchange', () => {
    if (wanted) location.reload();
    // Another tab changed to it. This one may miss files of its own version from now on.
    else announce(() => location.reload());
  });
  // An app on a phone can stay open for weeks without being loaded again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registration.update().catch(() => undefined);
  });
}

export function registerServiceWorker(): void {
  // Missing over plain http, except on localhost.
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}service-worker.js`)
    .then(watchForNewVersion)
    .catch((error: unknown) => console.warn('The app will not work offline:', error));
}

/** The files that are not yet on this device. Never answers without a service worker. */
export async function missingFiles(): Promise<OfflineFile[]> {
  const { active } = await navigator.serviceWorker.ready;
  const files = await new Promise<OfflineFile[]>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }: MessageEvent<OfflineFile[]>) => resolve(data);
    active?.postMessage('files', [port2]);
  });
  const stored = await Promise.all(files.map(({ key }) => caches.match(key)));
  return files.filter((_, index) => !stored[index]);
}

/** Simply asks for each file: the service worker stores whatever passes through it. */
export async function downloadFiles(
  files: readonly OfflineFile[],
  onProgress: (bytes: number) => void,
): Promise<void> {
  let done = 0;
  for (const { path, size } of files) {
    const response = await fetch(new URL(path, new URL(import.meta.env.BASE_URL, location.href)));
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    await response.arrayBuffer();
    done += size;
    onProgress(done);
  }
}
