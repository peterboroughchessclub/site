import type { Env } from './database';
import { updateSome } from './ecf-update';
import { handle } from './service';

// Wrapped, because Cloudflare's fetch refuses to be called as a method of something else.
const fetchPage = (url: string, options: RequestInit) => fetch(url, options);

export default {
  fetch: (request: Request, env: Env) => handle(request, env, fetchPage),
  scheduled: (_event: unknown, env: Env) => updateSome(env, fetchPage, new Date()),
};
