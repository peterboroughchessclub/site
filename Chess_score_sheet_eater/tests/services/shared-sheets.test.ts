import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const old = { id: 'a'.repeat(32), key: 'b'.repeat(32), gameId: 'game', sheet: 0 };
const next = { ...old, id: 'c'.repeat(32) };
const calls: string[] = [];
let status: (method: string) => number;

beforeEach(() => {
  const kept = new Map<string, string>();
  calls.length = 0;
  status = () => 200;
  vi.resetModules();
  vi.stubEnv('VITE_SHEETS_URL', 'https://service.test');
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => kept.set(name, value),
  });
  vi.stubGlobal('fetch', (url: string, { method }: { method: string }) => {
    calls.push(`${method} ${url.slice(-32, -31)}`);
    return Promise.resolve(new Response(null, { status: status(method) }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('replaces a shared sheet, and deletes the old copy only once the new one is there', async () => {
  const { replaceSheet, sentSheets } = await import('../../src/services/shared-sheets');
  await replaceSheet([], old, new Blob());
  await replaceSheet([old], next, new Blob());
  expect(calls).toEqual(['PUT a', 'PUT c', 'DELETE a']);
  expect(sentSheets()).toEqual([next]);
});

it('keeps the old copy if the new one is refused, and both if the old one cannot be deleted', async () => {
  const { replaceSheet, sentSheets } = await import('../../src/services/shared-sheets');
  await replaceSheet([], old, new Blob());
  status = () => 429;
  await expect(replaceSheet([old], next, new Blob())).rejects.toThrow('Too many');
  expect(sentSheets()).toEqual([old]);
  status = (method) => (method === 'DELETE' ? 500 : 200);
  await expect(replaceSheet([old], next, new Blob())).rejects.toThrow();
  // So both can still be deleted later.
  expect(sentSheets()).toEqual([old, next]);
});
