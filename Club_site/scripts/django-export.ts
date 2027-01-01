import { choice, day, flag, id, matching, optional, readFields, text, whole, type Fields, type Values } from '../server/fields';
import { readOptions } from '../server/polls';
import { TABLES } from '../server/tables';
import { readWeights } from '../server/templates';
import type { PairingType } from '../src/core/pairing';

/** Turns what `manage.py dumpdata club` writes into rows for the club's database. Touches no file and no database. */
interface Row {
  model: string;
  pk: number;
  fields: Record<string, unknown>;
}

export interface Import {
  /** In an order in which every row comes after those it refers to. */
  tables: Record<string, Values[]>;
  /** Nothing may be loaded while there are any. They name rows by number, never by what is in them. */
  problems: string[];
  /** What is not taken over, or was changed on the way. */
  remarks: string[];
}

/** Django's name for each field: ours. Fields that are needed in another form are handled below. */
const PLAYER = {
  first_name: 'firstName', last_name: 'lastName', ecf_code: 'ecfCode', is_active: 'isActive', email: 'email', phone: 'phone',
  joined_on: 'joinedOn', notes: 'notes', ecf_member_class: 'memberClass', ecf_member_expires: 'memberExpires',
  ecf_record_status: 'recordStatus', ratings_refreshed_at: 'ecfFetchedAt',
};
const COMPETITION = {
  name: 'name', kind: 'kind', time_control: 'timeControl', season: 'season', start_date: 'startDate', end_date: 'endDate',
  location: 'location', external_url: 'externalUrl', description: 'description', previous_season: 'previousSeason', is_active: 'isActive',
};
const MATCH = {
  competition: 'competition', white: 'white', black: 'black', result: 'result', from_ecf: 'fromEcf', played_on: 'playedOn',
  round_number: 'round', board_number: 'board', external_url: 'externalUrl', notes: 'notes',
};
const SPECIAL = { competition: 'competition', player: 'player', round_number: 'round', kind: 'kind' };
const RATING = { player: 'player', kind: 'kind', period: 'month', rating: 'rating', category: 'category' };
const NEWS = { title: 'title', slug: 'slug', published_on: 'publishedOn', summary: 'summary', body: 'body', is_published: 'isPublished' };
const POLL = { title: 'title', token: 'token', is_open: 'isOpen', created_at: 'createdAt' };
const VOTE = { poll: 'poll', voter_name: 'name' };

const ROUND_ROBIN = {
  never: ['w_never_met', 'w_met_last_once', 'w_met_last_twice'],
  once: ['w_gap_adjacent', 'w_gap_one', 'w_gap_two', 'w_gap_three', 'w_gap_far'],
  often: 'w_repeat',
};
const SWISS = {
  never: ['s_new_gap0', 's_new_gap1', 's_new_gap2', 's_new_gap3', 's_new_gap4', 's_new_gap5', 's_new_gap6', 's_new_far'],
  once: ['s_re_gap0', 's_re_gap1', 's_re_gap2', 's_re_gap3', 's_re_gap4', 's_re_gap5', 's_re_far'],
  often: 's_repeat',
};

/** Every model and field that is known, so that something newer on the live site is noticed instead of lost. */
const KNOWN: Record<string, string[]> = {
  player: Object.keys(PLAYER),
  competition: [...Object.keys(COMPETITION), 'entrants'],
  match: Object.keys(MATCH),
  specialresult: Object.keys(SPECIAL),
  rating: [...Object.keys(RATING), 'fetched_at'],
  pairingconfig: ['name', 'pairing_type', ...[ROUND_ROBIN, SWISS].flatMap(({ never, once, often }) => [...never, ...once, often])],
  newspost: Object.keys(NEWS),
  pollconfig: ['name'],
  pollconfigoption: ['config', 'label', 'order'],
  poll: [...Object.keys(POLL), 'config'],
  polloption: ['poll', 'label', 'order'],
  pollvote: [...Object.keys(VOTE), 'option', 'device_key'],
};
/** Times of Django's own book-keeping. */
const UNUSED_FIELDS = ['created_at', 'updated_at'];
/** A log of earlier fetches from the ECF. */
const UNUSED_MODELS = ['ratingrefreshrun'];

/** A moment, in the one form that the service compares as text. */
const moment = (value: unknown) => {
  const date = new Date(typeof value === 'string' ? value : NaN);
  if (Number.isNaN(date.getTime())) throw new Error('must be a time');
  return date.toISOString();
};

// The Django site knows no important news.
const newsFields: Fields = Object.fromEntries(Object.entries(TABLES.news.fields).filter(([name]) => name !== 'importantUntil'));

/** The same rules as for what people type, so that every row can be edited afterwards. */
const FIELDS = {
  players: { ...TABLES.players.fields, memberClass: text(40), memberExpires: optional(day), recordStatus: text(20), ecfFetchedAt: optional(moment) },
  competitions: TABLES.competitions.fields,
  matches: { ...TABLES.matches.fields, fromEcf: flag },
  specials: { competition: id, player: id, round: whole(1, 200), kind: choice('CW', 'C', 'R', 'B', 'W', 'D', 'L') },
  ratings: { player: id, kind: choice('STANDARD', 'RAPID', 'BLITZ'), month: day, rating: whole(0, 4000), category: text(2) },
  news: newsFields,
  polls: { title: text(200, { needed: true }), token: matching(/^[\w-]{16,64}$/, 'is not a key'), isOpen: flag, createdAt: moment },
  votes: { poll: id, name: text(100, { needed: true }) },
} satisfies Record<string, Fields>;

export function readExport(file: string): Import {
  const all = readRows(file);
  const problems: string[] = [];
  const remarks: string[] = [];

  const of = (model: string) => all.filter((row) => row.model === `club.${model}`).sort((a, b) => a.pk - b.pk);
  /** Does `work`, and notes what goes wrong with the row it is about. */
  const attempt = <T,>({ model, pk }: Row, work: () => T): T[] => {
    try {
      return [work()];
    } catch (error) {
      problems.push(`${model.slice(5)} ${String(pk)}: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  };
  const convert = (model: string, names: Record<string, string>, fields: Fields, adjust = (values: Record<string, unknown>) => values) =>
    of(model).flatMap((row) =>
      attempt(row, () => {
        const given = adjust(Object.fromEntries(Object.entries(names).map(([theirs, ours]) => [ours, row.fields[theirs]])));
        return { id: row.pk, ...readFields(fields, given, Object.keys(fields)) } as Values;
      }),
    );

  noteUnknown(all, remarks);

  const players = convert('player', PLAYER, FIELDS.players).map((player) => ({ ...player, ecfTriedAt: player['ecfFetchedAt'] ?? null }));
  const competitions = convert('competition', COMPETITION, FIELDS.competitions);
  const matches = convert('match', MATCH, FIELDS.matches);
  const specials = convert('specialresult', SPECIAL, FIELDS.specials).map(withoutId);
  const ratings = convert('rating', RATING, FIELDS.ratings).map(withoutId);
  const entrants = of('competition').flatMap((row) =>
    attempt(row, () => (row.fields['entrants'] as unknown[]).map((player) => ({ competition: row.pk, ...readFields({ player: id }, { player }) }))).flat(),
  );
  const news = convert('newspost', NEWS, FIELDS.news, (post) => {
    const slug = String(post['slug']);
    const allowed = slug.toLowerCase().replace(/[^a-z\d]+/g, '-').replace(/^-|-$/g, '');
    if (allowed !== slug) remarks.push(`The address of a news post changes from ${slug} to ${allowed}`);
    return { ...post, slug: allowed };
  });

  /** The answers of each poll, or of each list of answers, in the order in which they are shown. */
  const answers = (model: string, parent: string) =>
    Map.groupBy(
      of(model).sort((a, b) => Number(a.fields['order']) - Number(b.fields['order']) || a.pk - b.pk),
      (row) => Number(row.fields[parent]),
    );
  const labels = (rows: Row[] = []) => readOptions({ options: rows.map((row) => row.fields['label']) });

  const sets = answers('pollconfigoption', 'config');
  const pollTemplates = of('pollconfig').flatMap((row) =>
    attempt(row, () => ({ id: row.pk, ...readFields({ name: text(120, { needed: true }) }, row.fields, ['name']), options: labels(sets.get(row.pk)) })),
  );
  const options = answers('polloption', 'poll');
  const optionsOf = new Map(of('poll').flatMap((row) => attempt(row, () => [row.pk, labels(options.get(row.pk))] as const)));
  const polls = convert('poll', POLL, FIELDS.polls).map((poll) => ({ ...poll, options: optionsOf.get(Number(poll['id'])) ?? '[]' }));
  const choices = new Map(of('pollvote').map(({ pk, fields }) => [pk, (options.get(Number(fields['poll'])) ?? []).findIndex((row) => row.pk === fields['option'])]));
  const votes = convert('pollvote', VOTE, FIELDS.votes).map((vote) => {
    const index = choices.get(Number(vote['id'])) ?? -1;
    if (index < 0) problems.push(`pollvote ${String(vote['id'])}: its answer does not belong to its poll`);
    // Phones knew their votes by a cookie of the earlier website, which the new one cannot read.
    return { ...vote, choice: index, device: '' };
  });
  const pairingTemplates = of('pairingconfig').flatMap((row) =>
    attempt(row, () => {
      const type = choice('weighted-round-robin', 'weighted-swiss')(row.fields['pairing_type']) as PairingType;
      const { never, once, often } = type === 'weighted-swiss' ? SWISS : ROUND_ROBIN;
      const numbers = (names: string[]) => names.map((name) => row.fields[name] as number);
      return {
        id: row.pk, ...readFields({ name: text(120, { needed: true }) }, row.fields, ['name']), type,
        weights: readWeights(type, { never: numbers(never), once: numbers(once), often: row.fields[often] as number }),
      };
    }),
  );

  const tables = { players, competitions, entrants, matches, specials, ratings, news, pairingTemplates, pollTemplates, polls, votes };
  if (players.length === 0 || competitions.length === 0) problems.push('There are no players or no competitions in this file');
  // Rows that were refused above would only cause more complaints about those that refer to them.
  if (problems.length === 0) checkTogether(tables, problems);
  return { tables, problems, remarks };
}

function readRows(file: string): Row[] {
  let data: unknown;
  try {
    data = JSON.parse(file);
  } catch {
    throw new Error('This file is not complete JSON. Was it cut off, or does it begin with other output?');
  }
  const isRow = (row: unknown): row is Row =>
    typeof row === 'object' && row !== null && 'model' in row && typeof row.model === 'string' && 'pk' in row && 'fields' in row && typeof row.fields === 'object';
  if (!Array.isArray(data) || !data.every(isRow)) throw new Error('This is not a file from `manage.py dumpdata`');
  return data;
}

function noteUnknown(all: Row[], remarks: string[]) {
  for (const [model, rows] of Map.groupBy(all, (row) => row.model)) {
    const name = model.replace(/^club\./, '');
    const known = KNOWN[name];
    if (!known || !model.startsWith('club.')) {
      const isLog = UNUSED_MODELS.includes(name);
      remarks.push(`Not taken over: ${String(rows.length)} rows of ${model}${isLog ? ', a log that is not needed' : ', WHICH THIS IMPORT DOES NOT KNOW'}`);
      continue;
    }
    const fields = new Set(rows.flatMap((row) => Object.keys(row.fields)));
    for (const field of fields) {
      if (!known.includes(field) && !UNUSED_FIELDS.includes(field)) remarks.push(`Not taken over: the field ${field} of ${model}, WHICH THIS IMPORT DOES NOT KNOW`);
    }
  }
}

const REFERENCES: [table: string, field: string, to: string][] = [
  ['competitions', 'previousSeason', 'competitions'], ['entrants', 'player', 'players'], ['matches', 'competition', 'competitions'],
  ['matches', 'white', 'players'], ['matches', 'black', 'players'], ['specials', 'competition', 'competitions'],
  ['specials', 'player', 'players'], ['ratings', 'player', 'players'], ['votes', 'poll', 'polls'],
];
/** Fields that no two rows may share. Small and capital letters count as the same. */
const UNIQUE: [table: string, ...fields: string[]][] = [
  ['players', 'ecfCode'], ['entrants', 'competition', 'player'], ['specials', 'competition', 'player', 'round'],
  ['ratings', 'player', 'kind', 'month'], ['news', 'slug'], ['pairingTemplates', 'name'], ['pollTemplates', 'name'],
  ['polls', 'token'], ['votes', 'poll', 'name'],
];

/** What the database would refuse, said in a way that helps to find it. */
function checkTogether(tables: Record<string, Values[]>, problems: string[]) {
  const named = (table: string, row: Values) => `${table} ${String(row['id'] ?? Object.values(row).slice(0, 3).join('/'))}`;
  for (const [table, field, to] of REFERENCES) {
    const ids = new Set(tables[to]?.map((row) => row['id']));
    for (const row of tables[table] ?? []) {
      const target = row[field] ?? null;
      if (target !== null && !ids.has(target)) problems.push(`${named(table, row)}: its ${field} ${String(target)} is not in the file`);
    }
  }
  for (const [table, ...fields] of UNIQUE) {
    const seen = new Set<string>();
    for (const row of tables[table] ?? []) {
      const values = fields.map((field) => row[field] ?? null);
      if (values.includes(null)) continue;
      const key = table === 'polls' ? String(values[0]) : JSON.stringify(values).toLowerCase();
      if (seen.has(key)) problems.push(`${named(table, row)}: another row has the same ${fields.join(' and ')}`);
      seen.add(key);
    }
  }
  for (const row of tables['matches'] ?? []) {
    if (row['white'] === row['black']) problems.push(`${named('matches', row)}: White and Black are the same player`);
  }
}

function withoutId(row: Values): Values {
  return Object.fromEntries(Object.entries(row).filter(([name]) => name !== 'id'));
}

/** Cloudflare takes statements of up to 100,000 bytes. */
const MOST_BYTES = 80_000;
/** A letter takes up to three bytes, and a quotation mark is written twice. */
const LONGEST_TEXT = 20_000;

/** Empties all tables except accounts and sessions, and fills them. */
export function toSql(tables: Record<string, Values[]>): string {
  const names = Object.keys(tables);
  const lines = names.toReversed().map((name) => `DELETE FROM ${name};`);
  for (const name of names) {
    const rows = tables[name] ?? [];
    const later: string[] = [];
    const first = rows.map((row) => {
      const now = { ...row };
      for (const [field, value] of Object.entries(row)) {
        const set = (sql: string) => later.push(`UPDATE ${name} SET ${field} = ${sql} WHERE id = ${literal(row['id'] ?? null)};`);
        // A season may come before the one it refers to.
        if (field === 'previousSeason' && value !== null) {
          now[field] = null;
          set(literal(value));
        } else if (typeof value === 'string' && value.length > LONGEST_TEXT) {
          const pieces = [...value.matchAll(new RegExp(`[^]{1,${String(LONGEST_TEXT)}}`, 'gu'))].map(([piece]) => piece);
          now[field] = pieces.shift() ?? '';
          for (const piece of pieces) set(`${field} || ${literal(piece)}`);
        }
      }
      return now;
    });
    lines.push(...inserts(name, first), ...later);
  }
  lines.push('UPDATE changes SET version = version + 1;');
  return `${lines.join('\n')}\n`;
}

/** Makes a copy from `d1 export` something that can be run to go back to it. */
export function restorable(copy: string): string {
  const tables = [...copy.matchAll(/^CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)/gm)].map(([, name = '']) => name);
  const drops = tables.toReversed().map((name) => `DROP TABLE IF EXISTS ${name};\n`);
  // The ready answers are longer than Cloudflare takes, and the service makes them again.
  return drops.join('') + copy.replace(/^INSERT INTO "?answers"? .*\r?\n/gm, '');
}

function inserts(name: string, rows: Values[]): string[] {
  const [example] = rows;
  if (!example) return [];
  const columns = Object.keys(example);
  const start = `INSERT INTO ${name} (${columns.join()}) VALUES\n`;
  const statements: string[] = [];
  let batch: string[] = [];
  let bytes = 0;
  const finish = () => { if (batch.length) statements.push(`${start}${batch.join(',\n')};`); };
  for (const row of rows) {
    const line = `(${columns.map((column) => literal(row[column] ?? null)).join()})`;
    const size = Buffer.byteLength(line) + 2;
    if (batch.length && bytes + size > MOST_BYTES - 1000) {
      finish();
      batch = [];
      bytes = 0;
    }
    batch.push(line);
    bytes += size;
  }
  finish();
  return statements;
}

const literal = (value: string | number | null) => (typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : String(value ?? 'NULL'));
