import { Refusal, notFound, type Env } from './database';
import { updateCompetition, updatePlayer, updateTeamMatches, type Fetch } from './ecf-update';
import {
  addRow, changeMatch, checkCompetition, deleteRow, readLeague, readPrivatePlayers, readRatings, saveDates, saveEntrants, saveFixtures, saveGrid,
} from './league';
import { addPoll, castVote, changePoll, deletePoll, deleteVote, listPolls, showPoll } from './polls';
import {
  addUser, changeOwnPassword, deleteUser, listUsers, resetPassword, signIn, signOut, userOf, type User,
} from './sign-in';
import { changeRow, readyAnswer, TABLES, type TableName } from './tables';
import { deleteTemplate, listTemplates, saveTemplate, type TemplateKind } from './templates';

/**
 * The club's data: a Cloudflare Worker in front of a D1 database. See server/README.md for what each address does.
 * Three kinds of visitors: anyone, people who signed in (they may edit everything), and administrators (accounts).
 */
const MOST_BYTES = 1_000_000;

export async function handle(request: Request, env: Env, fetchPage: Fetch, now = new Date()): Promise<Response> {
  let response: Response;
  try {
    response = request.method === 'OPTIONS' ? allowed() : reply(await route(request, env, fetchPage, now));
  } catch (error) {
    response = refuse(error);
  }
  response.headers.set('Access-Control-Allow-Origin', env.SITE_ORIGIN);
  response.headers.set('Vary', 'Origin');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  return response;
}

/** What to send: text that is JSON already, something to turn into JSON, or nothing. */
type Answer = { json: string } | { value: unknown } | undefined;

async function route(request: Request, env: Env, fetchPage: Fetch, now: Date): Promise<Answer> {
  const { method } = request;
  const path = new URL(request.url).pathname.split('/').filter(Boolean);
  const [area = '', first = '', second = '', third = ''] = path;
  if (path.length > 4) throw notFound();
  const address = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const body = method === 'POST' || method === 'PUT' ? await readBody(request) : undefined;

  // For anyone
  if (method === 'GET' && path.length === 1) {
    if (area === 'league') return { json: await readyAnswer(env, 'league', () => readLeague(env)) };
    if (area === 'ratings') return { json: await readyAnswer(env, 'ratings', () => readRatings(env)) };
    if (area === 'news') {
      const { results } = await env.DB.prepare(
        "SELECT id, title, slug, publishedOn, summary, importantUntil, body <> '' AS hasText FROM news WHERE isPublished = 1 ORDER BY publishedOn DESC, id DESC",
      ).all();
      return { value: results };
    }
  }
  if (method === 'GET' && area === 'news' && path.length === 2) {
    const post = await env.DB.prepare('SELECT * FROM news WHERE slug = ? AND isPublished = 1').bind(first).first();
    if (!post) throw notFound();
    return { value: post };
  }
  if (area === 'vote' && path.length === 2) {
    if (method === 'PUT') await castVote(env, first, address, body);
    if (method === 'GET' || method === 'PUT') {
      const sent = method === 'PUT' ? String((body as { device: unknown }).device) : request.headers.get('Device-Key');
      return { value: await showPoll(env, first, sent) };
    }
  }
  if (area === 'sign-in' && method === 'POST' && path.length === 1) return { value: await signIn(env, address, body, now) };

  // For people who signed in
  const user = await userOf(request, env, now);
  if (!user) throw new Refusal(401, 'Sign in first');
  if (area === 'users') return users(env, user, method, path, body);
  if (area === 'me' && path.length === 1 && method === 'GET') return { value: user };
  if (area === 'me' && first === 'password' && method === 'PUT' && !second) return done(changeOwnPassword(env, user, body));
  if (area === 'me' && first === 'session' && method === 'DELETE' && !second) return done(signOut(request, env));
  if (area === 'edit') {
    const table = first;
    const id = second === '' ? null : numberIn(second);
    if (table === 'polls') {
      if (method === 'GET' && !id) return { value: await listPolls(env) };
      if (method === 'POST' && !id) return { value: await addPoll(env, body, now) };
      if (method === 'PUT' && id && !third) return done(changePoll(env, id, body));
      if (method === 'DELETE' && id) return done(third ? deleteVote(env, id, numberIn(third)) : deletePoll(env, id));
    }
    if (table === 'templates' && method === 'GET' && !id) return { value: await listTemplates(env) };
    if ((table === 'pairingTemplates' || table === 'pollTemplates') && !third) {
      const kind: TemplateKind = table;
      if (method === 'POST' && !id) return { value: await saveTemplate(env, kind, null, body) };
      if (method === 'PUT' && id) return { value: await saveTemplate(env, kind, id, body) };
      if (method === 'DELETE' && id) return done(deleteTemplate(env, kind, id));
    }
    if (table === 'teamMatches' && !id && !second) {
      if (method === 'GET') return { value: await env.DB.prepare('SELECT ecfTriedAt, ecfProblem FROM teamUpdates').first() };
      if (method === 'PUT') return { value: await updateTeamMatches(env, fetchPage, now) };
    }
    if (Object.hasOwn(TABLES, table)) return editTable(env, fetchPage, now, method, table as TableName, id, third, body);
  }
  throw notFound();
}

async function editTable(
  env: Env, fetchPage: Fetch, now: Date, method: string, table: TableName, id: number | null, part: string, body: unknown,
): Promise<Answer> {
  if (method === 'GET' && !id) {
    if (table === 'players') return { value: await readPrivatePlayers(env) };
    if (table === 'news') return { value: (await env.DB.prepare('SELECT * FROM news ORDER BY publishedOn DESC, id DESC').all()).results };
  }
  if (table === 'competitions' && !part && (method === 'POST' || method === 'PUT')) await checkCompetition(env, id, body);
  if (method === 'POST' && !id) return { value: await addRow(env, table, body) };
  if (!id) throw notFound();
  if (method === 'PUT' && table === 'competitions') {
    if (part === 'grid') return done(saveGrid(env, id, body));
    if (part === 'fixtures') return done(saveFixtures(env, id, body));
    if (part === 'dates') return done(saveDates(env, id, body));
    if (part === 'entrants') return done(saveEntrants(env, id, body));
  }
  if (method === 'POST' && part === 'update') {
    if (table === 'competitions') return { value: await updateCompetition(env, fetchPage, id, now) };
    if (table === 'players') return { value: await updatePlayer(env, fetchPage, id, now) };
  }
  if (part) throw notFound();
  if (method === 'PUT') return done(table === 'matches' ? changeMatch(env, id, body) : changeRow(env, table, id, body));
  if (method === 'DELETE') return done(deleteRow(env, table, id));
  throw notFound();
}

async function users(env: Env, by: User, method: string, [, first = '', second]: string[], body: unknown): Promise<Answer> {
  if (!by.isAdmin) throw new Refusal(403, 'Only an administrator can do this');
  if (second) throw notFound();
  if (method === 'GET' && !first) return { value: await listUsers(env) };
  if (method === 'POST' && !first) return { value: await addUser(env, body) };
  if (method === 'PUT' && first) return done(resetPassword(env, numberIn(first), body));
  if (method === 'DELETE' && first) return done(deleteUser(env, numberIn(first), by));
  throw notFound();
}

async function done(work: Promise<unknown>): Promise<undefined> {
  await work;
}

function numberIn(part: string): number {
  if (!/^[1-9]\d{0,14}$/.test(part)) throw notFound();
  return Number(part);
}

async function readBody(request: Request): Promise<unknown> {
  // `update` has nothing to say.
  const sent = await request.text();
  if (sent.length > MOST_BYTES) throw new Refusal(413, 'Too large');
  if (!sent) return {};
  try {
    const body: unknown = JSON.parse(sent);
    if (typeof body === 'object' && body !== null) return body;
  } catch {
    // Refused below.
  }
  throw new Refusal(400, 'This is not JSON');
}

function allowed(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Device-Key',
      'Access-Control-Max-Age': '86400',
    },
  });
}

function reply(answer: Answer): Response {
  if (!answer) return new Response(null, { status: 204 });
  const body = 'json' in answer ? answer.json : JSON.stringify(answer.value);
  return new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

function refuse(error: unknown): Response {
  if (error instanceof Refusal) return Response.json({ message: error.message }, { status: error.status });
  const text = error instanceof Error ? error.message : '';
  if (text.includes('UNIQUE constraint')) return Response.json({ message: 'There is one like this already' }, { status: 409 });
  if (text.includes('FOREIGN KEY constraint')) {
    return Response.json({ message: 'Other things still depend on this, or it refers to something that is gone' }, { status: 409 });
  }
  if (text.includes('CHECK constraint')) return Response.json({ message: 'This cannot be right' }, { status: 400 });
  console.error(error);
  return Response.json({ message: 'Something went wrong' }, { status: 500 });
}
