/** The page's side of offline/service-worker.js. That exists only in a finished build. */

interface OfflineFile {
  readonly path: string;
  readonly size: number;
  /** Where it is kept in the cache. */
  readonly key: string;
}

export function registerServiceWorker(): void {
  // Missing over plain http, except on localhost.
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}service-worker.js`)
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
