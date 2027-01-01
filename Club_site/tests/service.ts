import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { hash } from '../server/sign-in';
import type { Database, Env, Statement } from '../server/database';
import type { Fetch } from '../server/ecf-update';
import { handle } from '../server/service';

export const NOW = new Date('2027-01-01T12:00:00Z');
export const KEY = 'a'.repeat(64);
const ORIGIN = 'https://club.test';

type Value = string | number | null;
interface Prepared extends Statement {
  write(): { meta: { changes: number; last_row_id: number } };
}

/** D1 is SQLite, and so is this: the same SQL runs, without Cloudflare. */
export function database(): { db: Database; sql: DatabaseSync } {
  const sql = new DatabaseSync(':memory:');
  for (const file of readdirSync('server/migrations').sort()) sql.exec(readFileSync(`server/migrations/${file}`, 'utf8'));
  const prepare = (text: string, values: Value[] = []): Prepared => ({
    bind: (...bound) => prepare(text, bound),
    all: <Row>() => Promise.resolve({ results: sql.prepare(text).all(...values) as Row[] }),
    first: <Row>() => Promise.resolve((sql.prepare(text).get(...values) as Row | undefined) ?? null),
    run() {
      return Promise.resolve().then(() => this.write());
    },
    write() {
      const { changes, lastInsertRowid } = sql.prepare(text).run(...values);
      return { meta: { changes: Number(changes), last_row_id: Number(lastInsertRowid) } };
    },
  });
  const batch = (statements: Statement[]) =>
    Promise.resolve().then(() => {
      sql.exec('BEGIN');
      try {
        const results = statements.map((statement) => (statement as Prepared).write());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    });
  return { db: { prepare, batch }, sql };
}

/** The service with two people: the administrator `boss` and the editor `helper`, both with `KEY`. */
export async function service() {
  const { db, sql } = database();
  const limits = { signIns: true, votes: true };
  const env: Env = {
    DB: db,
    SIGN_INS: { limit: () => Promise.resolve({ success: limits.signIns }) },
    VOTES: { limit: () => Promise.resolve({ success: limits.votes }) },
    SITE_ORIGIN: ORIGIN,
  };
  for (const [name, isAdmin] of [['boss', 1], ['helper', 0]] as const) {
    sql.prepare('INSERT INTO users (name, salt, keyHash, isAdmin) VALUES (?, ?, ?, ?)').run(name, 's', await hash(`s${KEY}`), isAdmin);
  }
  const pages = new Map<string, string | number>();
  const asked: string[] = [];
  const fetchPage: Fetch = (url) => {
    asked.push(url);
    const page = pages.get(url) ?? 404;
    return Promise.resolve(typeof page === 'number' ? new Response('', { status: page }) : new Response(page));
  };

  const call = async (method: string, path: string, body?: unknown, { token = '', device = '', now = NOW } = {}) => {
    const request = new Request(`https://service.test${path}`, {
      method,
      headers: { Origin: ORIGIN, ...(token && { Authorization: `Bearer ${token}` }), ...(device && { 'Device-Key': device }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const response = await handle(request, env, fetchPage, now);
    const text = await response.text();
    // The tests know what they asked for.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, headers: response.headers, data: (text ? JSON.parse(text) : null) as any };
  };
  const signIn = async (name: string) => (await call('POST', '/sign-in', { name, key: KEY })).data.token as string;
  const as = (token: string) => (method: string, path: string, body?: unknown) => call(method, path, body, { token });
  return { env, sql, pages, asked, limits, fetchPage, call, as, signIn, helper: as(await signIn('helper')), boss: as(await signIn('boss')) };
}

/** An ECF table of players by rounds. Each player: first name, last name, code, and what happened in each round. */
export function swissPage(...players: [string, string, string, ...string[]][]): string {
  const rows = players.map(([first, last, code, ...rounds], i) =>
    [`${String(i + 1)}.`, '', '', '', first, last, '', ...rounds, '', code].map((cell) => `<td>${cell}</td>`).join(''),
  );
  return `<table><tr><th>No.</th></tr>${rows.map((row) => `<tr class="x">${row}</tr>`).join('\n')}</table>`;
}

export function eventPage(...games: [day: string, white: string, score: string, black: string][]): string {
  const rows = games.map(([day, white, score, black], i) =>
    [`${String(i + 1)}.`, day, '', '', '', `<a href="/x">${white}</a>`, '', '', score, black].map((cell) => `<td>${cell}</td>`).join(''),
  );
  return `<table>${rows.map((row) => `<tr>${row}</tr>`).join('')}</table>`;
}
