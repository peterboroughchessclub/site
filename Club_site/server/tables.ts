import { ECF_CODE } from '../src/core/ecf';
import { notFound, type Env, type Statement } from './database';
import { choice, day, flag, id, link, matching, optional, readFields, text, whole, type Fields } from './fields';

/** Tables whose rows people add, change and delete one at a time, in a form. */
export interface Table {
  fields: Fields;
  required: string[];
  /** The ready answer that shows these rows, if any. */
  area?: Area;
}

export type Area = 'league' | 'ratings';

export const TABLES = {
  players: {
    area: 'league',
    required: ['firstName', 'lastName'],
    fields: {
      firstName: text(60, { needed: true }),
      lastName: text(60, { needed: true }),
      ecfCode: optional(matching(ECF_CODE, 'must be six digits and a letter, such as 356372J', (code) => code.toUpperCase())),
      isActive: flag,
      email: text(200),
      phone: text(30),
      joinedOn: optional(day),
      notes: text(5000),
    },
  },
  competitions: {
    area: 'league',
    required: ['name'],
    fields: {
      name: text(120, { needed: true }),
      kind: choice('LEAGUE', 'TOURNAMENT'),
      timeControl: choice('CLASSICAL', 'RAPID', 'BLITZ', 'BULLET'),
      season: text(20),
      startDate: optional(day),
      endDate: optional(day),
      location: text(120),
      externalUrl: link,
      description: text(5000),
      previousSeason: optional(id),
      isActive: flag,
    },
  },
  matches: {
    area: 'league',
    required: ['competition', 'white', 'black'],
    fields: {
      competition: id,
      white: id,
      black: id,
      result: choice('1-0', '0-1', '0.5-0.5', 'UNPLAYED'),
      playedOn: optional(day),
      round: optional(whole(1, 200)),
      board: optional(whole(1, 200)),
      externalUrl: link,
      notes: text(5000),
    },
  },
  teamMatches: {
    area: 'league',
    required: ['home', 'away', 'playedOn'],
    fields: {
      competition: text(120),
      home: text(120, { needed: true }),
      away: text(120, { needed: true }),
      playedOn: day,
      startsAt: optional(matching(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time, such as 19:30')),
      venue: text(300),
    },
  },
  news: {
    required: ['title', 'slug', 'publishedOn'],
    fields: {
      title: text(200, { needed: true }),
      slug: matching(/^[a-z\d]+(-[a-z\d]+)*$/, 'small letters, digits and single hyphens only'),
      publishedOn: day,
      importantUntil: optional(day),
      summary: text(1000),
      body: text(100_000),
      isPublished: flag,
    },
  },
} satisfies Record<string, Table>;

export type TableName = keyof typeof TABLES;

/** Names in the SQL come from the lists above, never from the request. */
export async function addRow(env: Env, name: TableName, body: unknown): Promise<{ id: number }> {
  const table: Table = TABLES[name];
  const values = readFields(table.fields, body, table.required);
  const names = Object.keys(values);
  const [added] = await change(env, table.area, [
    env.DB.prepare(`INSERT INTO ${name} (${names.join()}) VALUES (${names.map(() => '?').join()})`).bind(
      ...Object.values(values),
    ),
  ]);
  return { id: added?.meta.last_row_id ?? 0 };
}

export async function changeRow(env: Env, name: TableName, row: number, body: unknown, only?: string[]): Promise<void> {
  const table: Table = TABLES[name];
  const fields = Object.entries(table.fields).filter(([field]) => !only || only.includes(field));
  const values = readFields(Object.fromEntries(fields), body);
  const names = Object.keys(values);
  if (names.length === 0) return;
  const [changed] = await change(env, table.area, [
    env.DB.prepare(`UPDATE ${name} SET ${names.map((field) => `${field} = ?`).join()} WHERE id = ?`).bind(
      ...Object.values(values),
      row,
    ),
  ]);
  if (!changed?.meta.changes) throw notFound();
}

export async function deleteRow(env: Env, name: TableName, row: number): Promise<void> {
  const table: Table = TABLES[name];
  const [deleted] = await change(env, table.area, [env.DB.prepare(`DELETE FROM ${name} WHERE id = ?`).bind(row)]);
  if (!deleted?.meta.changes) throw notFound();
}

/** Everything that writes what `readyAnswer` shows goes through here, so that no old answer is ever sent. */
export function change(env: Env, areas: Area | Area[] | undefined, statements: Statement[]) {
  const count = [areas ?? []]
    .flat()
    .map((area) => env.DB.prepare('UPDATE changes SET version = version + 1 WHERE area = ?').bind(area));
  return env.DB.batch([...statements, ...count]);
}

/**
 * The whole league is read by every visitor and changes once a week, so the finished text is stored. An answer that
 * was put together while something changed carries the version from before, and is not used.
 */
export async function readyAnswer(env: Env, area: Area, build: () => Promise<unknown>): Promise<string> {
  const ready = await env.DB.prepare(
    `SELECT changes.version, body FROM changes
     LEFT JOIN answers ON answers.area = changes.area AND answers.version = changes.version WHERE changes.area = ?`,
  )
    .bind(area)
    .first<{ version: number; body: string | null }>();
  if (ready?.body) return ready.body;
  const body = JSON.stringify(await build());
  await env.DB.prepare('INSERT OR REPLACE INTO answers VALUES (?, ?, ?)').bind(area, ready?.version ?? 0, body).run();
  return body;
}
