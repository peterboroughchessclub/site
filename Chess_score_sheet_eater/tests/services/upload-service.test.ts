import { beforeEach, describe, expect, it } from 'vitest';
import { handle, type Bucket, type Env } from '../../server/service';
import { UNIT_SQUARE } from '../../src/core/scoresheet/layout';
import { packSheet, type SharedSheet } from '../../src/core/scoresheet/shared-sheet';

const ORIGIN = 'https://app.test';
const id = 'a'.repeat(32);
const key = 'b'.repeat(32);

class MemoryBucket implements Bucket {
  readonly objects = new Map<string, { value: ArrayBuffer | string; customMetadata: Record<string, string> }>();
  head = (name: string) => Promise.resolve(this.objects.get(name) ?? null);
  get = (name: string) => {
    const object = this.objects.get(name);
    return Promise.resolve(object ? { arrayBuffer: () => new Response(object.value).arrayBuffer() } : null);
  };
  put = (name: string, value: ArrayBuffer | string, options?: { customMetadata?: Record<string, string> }) => {
    this.objects.set(name, { value, customMetadata: options?.customMetadata ?? {} });
    return Promise.resolve();
  };
  delete = (name: string) => {
    this.objects.delete(name);
    return Promise.resolve();
  };
  list = ({ prefix, limit = 1000 }: { prefix: string; limit?: number }) => {
    const objects = [...this.objects.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ key: name }));
    return Promise.resolve({ objects: objects.slice(0, limit), truncated: objects.length > limit });
  };
}

const sheet: SharedSheet = {
  version: 2,
  result: 'right',
  id,
  savedOn: '2026-12-29',
  form: 'two-by-27',
  box: { x: 0, y: 0, width: 1, height: 1 },
  corners: [UNIT_SQUARE, UNIT_SQUARE],
  notation: 'algebraic',
  moves: ['e4'],
  cells: { '1w': 0 },
  unlike: [],
  writer: null,
  permission: 'given',
};
const file = (change: object = {}) => packSheet({ ...sheet, ...change }, new Uint8Array([0xff, 0xd8, 0xff, 0]));

describe('upload service', () => {
  let bucket: MemoryBucket;
  let env: Env;
  beforeEach(() => {
    bucket = new MemoryBucket();
    env = {
      SHEETS: bucket,
      UPLOADS: { limit: () => Promise.resolve({ success: true }) },
      APP_ORIGIN: ORIGIN,
      OWNER_KEY: 'secret',
    };
  });

  const user = (method: string, body?: Blob, headers: Record<string, string> = {}) =>
    handle(
      new Request(`https://service.test/sheets/${id}`, {
        method,
        headers: { Origin: ORIGIN, 'Delete-Key': key, ...headers },
        ...(body ? { body } : {}),
      }),
      env,
    );
  const owner = (method: string, path: string, given = 'secret') =>
    handle(new Request(`https://service.test${path}`, { method, headers: { Authorization: `Bearer ${given}` } }), env);

  it('keeps a sheet once, and answers a second try the same way', async () => {
    expect((await user('PUT', file())).status).toBe(201);
    expect((await user('PUT', file())).status).toBe(200);
    expect([...bucket.objects.keys()]).toEqual([`sheets/${id}`]);
  });

  it('refuses anything else', async () => {
    expect((await user('PUT', new Blob(['hello']))).status).toBe(400);
    expect((await user('PUT', file({ id: 'c'.repeat(32) }))).status).toBe(400);
    expect((await user('PUT', file(), { Origin: 'https://other.test' })).status).toBe(403);
    expect((await user('PUT', file(), { 'Content-Length': '7000000' })).status).toBe(413);
    env = { ...env, UPLOADS: { limit: () => Promise.resolve({ success: false }) } };
    expect((await user('PUT', file())).status).toBe(429);
    expect(bucket.objects.size).toBe(0);
  });

  it('stops when there are enough', async () => {
    for (let n = 0; n < 1000; n++) await bucket.put(`sheets/${n}`, '');
    expect((await user('PUT', file())).status).toBe(503);
  });

  it('shows sheets to nobody but the owner', async () => {
    await user('PUT', file());
    expect((await user('GET')).status).toBe(405);
    for (const path of ['/sheets', `/sheets/${id}`, '/withdrawn']) {
      expect((await owner('GET', path, 'wrong')).status).toBe(403);
    }
    expect(await (await owner('GET', '/sheets')).json()).toEqual({ ids: [id], cursor: null });
    expect((await (await owner('GET', `/sheets/${id}`)).arrayBuffer()).byteLength).toBe(file().size);
    // Without a key set, there is no owner.
    env = { ...env, OWNER_KEY: '' };
    expect((await owner('GET', '/sheets', '')).status).toBe(403);
  });

  it('lets only the sender withdraw a sheet, even after it was collected', async () => {
    await user('PUT', file());
    expect((await user('DELETE', undefined, { 'Delete-Key': 'd'.repeat(32) })).status).toBe(403);
    await owner('DELETE', `/sheets/${id}`);
    expect((await user('PUT', file())).status).toBe(200);
    expect(await (await owner('GET', '/sheets')).json()).toMatchObject({ ids: [] });

    expect((await user('DELETE')).status).toBe(200);
    expect((await user('DELETE')).status).toBe(200);
    expect(await (await owner('GET', '/withdrawn')).json()).toMatchObject({ ids: [id] });
    expect((await user('PUT', file())).status).toBe(410);
  });
});
