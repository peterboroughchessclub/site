/**
 * The upload service for verified sheets: a Cloudflare Worker in front of a private R2 bucket.
 * Nobody can list or open sheets without the owner's key. See server/README.md.
 *
 * What the bucket holds:
 * - `sheets/<id>`: a sheet that waits for the owner
 * - `collected/<id>`: a mark that the owner has taken it, so that it can still be withdrawn
 * - `withdrawn/<id>`: a mark that whoever shared it wants it gone
 */
import { isId, MOST_BYTES, packSheet, unpackSheet } from '../src/core/scoresheet/shared-sheet';

/** The part of Cloudflare's R2 interface used here, so that tests need no Cloudflare. */
export interface Bucket {
  head(key: string): Promise<{ customMetadata?: Record<string, string> } | null>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: ArrayBuffer | string, options?: { customMetadata?: Record<string, string> }): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; limit?: number; cursor?: string }): Promise<{
    objects: { key: string }[];
    truncated: boolean;
    cursor?: string;
  }>;
}

export interface Env {
  SHEETS: Bucket;
  UPLOADS: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** The address of the app, such as https://example.com */
  APP_ORIGIN: string;
  /** A secret, set with `wrangler secret put OWNER_KEY`. */
  OWNER_KEY?: string;
}

/** Times `MOST_BYTES` this stays inside the free 10 GB, however hard someone tries. */
const MOST_WAITING = 1000;

export async function handle(request: Request, env: Env): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const [, area = '', id, ...rest] = pathname.split('/');
  if (rest.length > 0 || (id !== undefined && !isId(id))) return answer(404, 'Not found');

  if (await isOwner(request, env)) return forOwner(request.method, area, id, searchParams.get('cursor'), env);

  if (request.headers.get('Origin') !== env.APP_ORIGIN) return answer(403, 'Not allowed');
  const response = await forUser(request, area, id, env);
  response.headers.set('Access-Control-Allow-Origin', env.APP_ORIGIN);
  response.headers.set('Vary', 'Origin');
  return response;
}

async function forUser(request: Request, area: string, id: string | undefined, env: Env): Promise<Response> {
  if (area !== 'sheets' || !id) return answer(404, 'Not found');
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'PUT, DELETE',
        'Access-Control-Allow-Headers': 'Content-Type, Delete-Key',
        'Access-Control-Max-Age': '86400',
      },
    });
  }
  const { success } = await env.UPLOADS.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
  if (!success) return answer(429, 'Too many at once. Try again in a minute.');

  const key = request.headers.get('Delete-Key');
  if (!isId(key)) return answer(400, 'The delete key is missing');
  const keyHash = await hash(key);
  const before = (await env.SHEETS.head(`sheets/${id}`)) ?? (await env.SHEETS.head(`collected/${id}`));
  // Also answers a second try, after the reply to the first was lost.
  if (before && before.customMetadata?.keyHash !== keyHash) return answer(403, 'Not allowed');
  const isWithdrawn = (await env.SHEETS.head(`withdrawn/${id}`)) !== null;

  if (request.method === 'DELETE') {
    if (!before) return isWithdrawn ? answer(200, 'Deleted') : answer(404, 'Not found');
    await env.SHEETS.put(`withdrawn/${id}`, '');
    await env.SHEETS.delete(`sheets/${id}`);
    await env.SHEETS.delete(`collected/${id}`);
    return answer(200, 'Deleted');
  }
  if (request.method !== 'PUT') return answer(405, 'Not allowed');
  if (isWithdrawn) return answer(410, 'This sheet was deleted');
  if (before) return answer(200, 'Already here');
  // Refused before reading it, if the sender is honest about the size. `unpackSheet` checks too.
  if (Number(request.headers.get('Content-Length') ?? 0) > MOST_BYTES) return answer(413, 'Too large');
  const unpacked = unpackSheet(new Uint8Array(await request.arrayBuffer()));
  if (unpacked?.sheet.id !== id) return answer(400, 'This is not a verified sheet');
  const waiting = await env.SHEETS.list({ prefix: 'sheets/', limit: MOST_WAITING });
  if (waiting.truncated || waiting.objects.length >= MOST_WAITING) {
    return answer(503, 'There are enough sheets for now. Thank you!');
  }
  // Packed again, so that only the fields that were checked are kept.
  const clean = await packSheet(unpacked.sheet, new Uint8Array(unpacked.photo)).arrayBuffer();
  await env.SHEETS.put(`sheets/${id}`, clean, { customMetadata: { keyHash } });
  return answer(201, 'Thank you');
}

async function forOwner(
  method: string,
  area: string,
  id: string | undefined,
  cursor: string | null,
  env: Env,
): Promise<Response> {
  if (method === 'GET' && !id && (area === 'sheets' || area === 'withdrawn')) {
    const page = await env.SHEETS.list({ prefix: `${area}/`, ...(cursor ? { cursor } : {}) });
    const ids = page.objects.map(({ key }) => key.slice(area.length + 1));
    return Response.json({ ids, cursor: page.truncated ? page.cursor : null });
  }
  if (area !== 'sheets' || !id) return answer(404, 'Not found');
  const object = await env.SHEETS.get(`sheets/${id}`);
  if (!object) return answer(404, 'Not found');
  if (method === 'GET') return new Response(await object.arrayBuffer());
  if (method === 'DELETE') {
    // The owner has it now, or does not want it. Either way it need not stay online.
    const { customMetadata = {} } = (await env.SHEETS.head(`sheets/${id}`)) ?? {};
    await env.SHEETS.put(`collected/${id}`, '', { customMetadata });
    await env.SHEETS.delete(`sheets/${id}`);
    return answer(200, 'Collected');
  }
  return answer(405, 'Not allowed');
}

async function isOwner(request: Request, { OWNER_KEY }: Env): Promise<boolean> {
  const given = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  // Hashes are compared, because comparing the keys would take longer the more of it is right.
  return !!OWNER_KEY && !!given && (await hash(given)) === (await hash(OWNER_KEY));
}

async function hash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function answer(status: number, message: string): Response {
  return Response.json({ message }, { status });
}
