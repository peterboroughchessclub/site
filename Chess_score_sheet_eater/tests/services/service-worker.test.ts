import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addFiles, listFiles, type OfflineFile } from '../../offline/plugin';
import { SCREENS } from '../../offline/screens';

const SCOPE = 'https://example.test/app/';
const SCRIPT = readFileSync('offline/service-worker.js', 'utf8');

/** Runs the real script with a browser made of a Map and a list of requests. */
function start(files: OfflineFile[], stored = new Map<string, Response>()) {
  const listeners = new Map<string, (event: unknown) => void>();
  const requested: string[] = [];
  const network = { online: true };
  const urlOf = (request: string | { url: string }) =>
    typeof request === 'string' ? request : request.url;
  const cache = {
    match: (key: string) => Promise.resolve(stored.get(key)?.clone()),
    put: (key: string, response: Response) => Promise.resolve(void stored.set(key, response)),
    keys: () => Promise.resolve([...stored.keys()].map((url) => ({ url }))),
    delete: (key: string | { url: string }) => Promise.resolve(stored.delete(urlOf(key))),
  };
  const scriptScope = {
    registration: { scope: SCOPE },
    clients: { claim: () => Promise.resolve() },
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
  };
  const fetchFile = (request: Request) => {
    requested.push(request.url);
    if (!network.online) return Promise.reject(new TypeError('offline'));
    return Promise.resolve(new Response(`contents of ${request.url}`));
  };
  new Function('self', 'caches', 'fetch', addFiles(SCRIPT, files))(
    scriptScope,
    { open: () => Promise.resolve(cache) },
    fetchFile,
  );

  const fire = async (type: string) => {
    let work: Promise<unknown> | undefined;
    listeners.get(type)?.({ waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  };
  /** The text of the answer, or undefined if the request is left to the browser. */
  const get = async (path: string, mode = 'cors') => {
    let answer: Promise<Response> | undefined;
    const request = { method: 'GET', mode, url: SCOPE + path };
    listeners.get('fetch')?.({
      request,
      respondWith: (promise: Promise<Response>) => (answer = promise),
    });
    return answer && (await (await answer).text());
  };
  return { fire, get, network, requested, stored };
}

const PAGE = { path: 'index.html', hash: '1', size: 1, core: true };
const MODEL = { path: 'reader/reader.onnx', hash: '1', size: 1, core: false };

describe('service worker', () => {
  it('opens every screen without a connection after the first visit', async () => {
    const worker = start([PAGE, MODEL]);
    await worker.fire('install');
    expect(worker.requested).toEqual([`${SCOPE}index.html`]);

    worker.network.online = false;
    expect(await worker.get('board', 'navigate')).toBe(`contents of ${SCOPE}index.html`);
    await expect(worker.get('reader/reader.onnx')).rejects.toThrow('offline');
  });

  it('keeps larger files once they have been used', async () => {
    const worker = start([PAGE, MODEL]);
    await worker.get('reader/reader.onnx');
    worker.network.online = false;
    expect(await worker.get('reader/reader.onnx')).toContain('reader.onnx');
  });

  it('leaves other addresses alone', async () => {
    expect(await start([PAGE]).get('something/else.json')).toBeUndefined();
  });

  it('downloads only what changed in a new version, and removes the old', async () => {
    const old = start([PAGE, MODEL]);
    await old.fire('install');
    await old.get('reader/reader.onnx');

    const next = start([{ ...PAGE, hash: '2' }, MODEL], old.stored);
    await next.fire('install');
    // The pages of the old version are still open, and need their own files.
    expect(next.stored.size).toBe(3);
    await next.fire('activate');
    expect([...next.stored.keys()]).toEqual([
      `${SCOPE}reader/reader.onnx?v=1`,
      `${SCOPE}index.html?v=2`,
    ]);
    await next.get('reader/reader.onnx');
    expect(next.requested).toEqual([`${SCOPE}index.html`]);
  });
});

describe('listFiles', () => {
  it('marks what the page itself names as needed from the start', () => {
    const folder = mkdtempSync(join(tmpdir(), 'offline-'));
    try {
      mkdirSync(join(folder, 'assets'));
      writeFileSync(join(folder, 'index.html'), '<script src="/assets/index-1.js"></script>');
      writeFileSync(join(folder, 'assets', 'index-1.js'), 'start');
      writeFileSync(join(folder, 'assets', 'worker-2.js'), 'later');
      writeFileSync(join(folder, 'service-worker.js'), 'not part of the list');
      const files = listFiles(folder);
      expect(files.map(({ path, core }) => [path, core]).sort()).toEqual([
        ['assets/index-1.js', true],
        ['assets/worker-2.js', false],
        ['index.html', true],
      ]);
      expect(files.find(({ path }) => path.endsWith('worker-2.js'))?.size).toBe(5);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe('screens', () => {
  it('are all known to the build, so that each can be opened directly', () => {
    const routes = [...readFileSync('src/app/App.tsx', 'utf8').matchAll(/<Route path="(\w+)"/g)];
    expect(SCREENS).toEqual(routes.map(([, path]) => path));
  });
});
