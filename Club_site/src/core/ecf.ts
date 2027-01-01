import { addDays, readDay } from './days';
import { roundHalfEven } from './ratings';
import type { Match, RatingKind, Result } from './types';

/**
 * Reads pages of the English Chess Federation's rating website. They are made for people, so anything may be
 * missing; what cannot be read is left out. Plain text searches, because Cloudflare has no page parser to offer.
 */
export class EcfError extends Error {}

export interface EcfGame {
  round: number;
  /** An ECF code, or the full name on pages that show no codes. */
  white: string;
  black: string;
  result: Exclude<Result, 'UNPLAYED'>;
  playedOn: string | null;
}

export interface EcfPlayer {
  key: string;
  firstName: string;
  lastName: string;
  ecfCode: string | null;
}

export interface EcfResults {
  players: EcfPlayer[];
  games: EcfGame[];
}

export type Layout = 'swiss' | 'event';

const SITE = 'https://rating.englishchess.org.uk/';
export const ECF_CODE = /^\d{6}[A-Z]$/;

export function layoutOf(url: string): Layout | null {
  if (!url.startsWith(SITE)) return null;
  return url.includes('list-games-swiss') ? 'swiss' : url.includes('list-games-event') ? 'event' : null;
}

export function profileUrl(ecfCode: string): string {
  return `${SITE}players?ECF_code=${encodeURIComponent(ecfCode)}`;
}

/** A table of players by rounds: codes, but no dates. `knownDates` are those of rounds stored before. */
export function readSwiss(page: string, startDate: string | null, knownDates: Map<number, string>): EcfResults {
  const codes = new Map<string, string>();
  const players: EcfPlayer[] = [];
  const lines: { code: string; cells: string[] }[] = [];
  for (const cells of numberedRows(page)) {
    const code = (cells.at(-1) ?? '').toUpperCase();
    if (!ECF_CODE.test(code)) continue;
    codes.set(parseInt(cells[0] ?? '').toString(), code);
    players.push({ key: code, ecfCode: code, firstName: cells[4] ?? '', lastName: cells[5] ?? '' });
    lines.push({ code, cells: cells.slice(7, -2) });
  }
  const games = lines.flatMap(({ code, cells }) =>
    cells.flatMap((cell, i) => {
      // "1 12+" is White against number 12, won. Black's row has the same game again.
      const [, opponent = '', sign = ''] = /^1\s+(\d+)([+\-–=])/.exec(cell) ?? [];
      const black = codes.get(opponent);
      if (!black) return [];
      const result = sign === '+' ? '1-0' : sign === '=' ? '0.5-0.5' : '0-1';
      return [{ round: i + 1, white: code, black, result } as const];
    }),
  );
  const dates = roundDates(startDate, knownDates, Math.max(0, ...games.map(({ round }) => round)));
  return { players, games: games.map((game) => ({ ...game, playedOn: dates.get(game.round) ?? null })) };
}

const SCORES: Record<string, EcfGame['result']> = {
  '1-0': '1-0', '0-1': '0-1', '½-½': '0.5-0.5', '1/2-1/2': '0.5-0.5',
};

/** A row for every game: dates, but no codes. */
export function readEvent(page: string): EcfResults {
  const rows = numberedRows(page).flatMap((cells) => {
    const playedOn = readDay(cells[1] ?? '');
    return cells.length >= 10 && playedOn ? [{ playedOn, white: cells[5] ?? '', score: cells[8] ?? '', black: cells[9] ?? '' }] : [];
  });
  const days = [...new Set(rows.map(({ playedOn }) => playedOn))].sort();
  const games = rows.flatMap(({ playedOn, white, black, score }) => {
    const result = SCORES[score];
    return result && white && black ? [{ round: days.indexOf(playedOn) + 1, playedOn, white, black, result }] : [];
  });
  const names = new Set(games.flatMap(({ white, black }) => [white, black]));
  const players = [...names].map((name) => {
    const words = name.split(' ');
    return { key: name, ecfCode: null, firstName: words.slice(0, -1).join(' ') || name, lastName: words.at(-1) ?? name };
  });
  return { players, games };
}

/** The club plays every week, but not on the first such weekday of a month. */
function nextRound(day: string): string {
  const next = addDays(day, 7);
  return Number(next.slice(8)) > 7 ? next : nextRound(next);
}

function roundDates(startDate: string | null, known: Map<number, string>, count: number): Map<number, string> {
  const dates = startDate ? new Map([[1, startDate]]) : new Map(known);
  const last = Math.max(0, ...dates.keys());
  let day = dates.get(last);
  for (let round = last + 1; day && round <= count; round++) {
    day = nextRound(day);
    dates.set(round, day);
  }
  return dates;
}

export interface EcfRating {
  kind: RatingKind;
  month: string;
  rating: number;
  category: string;
}

export interface EcfProfile {
  ratings: EcfRating[];
  memberClass: string;
  memberExpires: string | null;
  recordStatus: string;
}

const KINDS: RatingKind[] = ['STANDARD', 'RAPID', 'BLITZ'];

/** A player's page: every month's ratings, and the membership. */
export function readProfile(page: string): EcfProfile {
  const all = rows(page);
  const ratings = new Map<string, EcfRating>();
  for (const cells of all) {
    const month = /^\w{3} \d{4}$/.test(cells[3] ?? '') ? readDay(cells[3] ?? '') : null;
    if (!month) continue;
    KINDS.forEach((kind, i) => {
      const [, rating, category = ''] = /^(\d+)([A-Za-z]?)/.exec(cells[i] ?? '') ?? [];
      const key = `${kind} ${month}`;
      if (rating && !ratings.has(key)) ratings.set(key, { kind, month, rating: onNewScale(Number(rating), month), category });
    });
  }
  if (ratings.size === 0) throw new EcfError('The ECF page shows no ratings. Is the code right?');

  const labelled = (label: string) => all.map((cells) => cells.filter(Boolean)).find(([first]) => first === label);
  const [, memberClass = '', expires = ''] = labelled('Class:') ?? [];
  const [, status = ''] = labelled('Status:') ?? [];
  return {
    ratings: [...ratings.values()],
    // "5 (symbol) Gold": only the word means something to a member.
    memberClass: memberClass.replace(/^\d+\s*/, '').replace(/[^\w\s/-]/g, '').trim(),
    memberExpires: readDay(expires),
    recordStatus: ['Active', 'Inactive', 'Deceased', 'Merged'].includes(status) ? status : '',
  };
}

/** Until 2021 the ECF had grades up to about 300. This is its own formula for today's scale. */
function onNewScale(rating: number, month: string): number {
  return month < '2021-01-01' && rating < 600 ? roundHalfEven(rating * 7.5 + 700) : rating;
}

export interface Merge {
  added: Omit<Match, 'id' | 'competition' | 'externalUrl' | 'notes' | 'board'>[];
  changed: Pick<Match, 'id' | 'result' | 'playedOn'>[];
  /** Byes in a round where the player did have a game. They would count twice. */
  clearedByes: { player: number; round: number }[];
  results: number;
}

/** What to change so that `matches` agree with the ECF. Nothing is ever deleted, and dates set by hand stay. */
export function mergeGames(
  matches: Match[],
  byes: { player: number; round: number }[],
  games: EcfGame[],
  playerOf: Map<string, number>,
): Merge {
  const merge: Merge = { added: [], changed: [], clearedByes: [], results: 0 };
  const stored = Map.groupBy(matches, (match) => meeting(match.round, match.white, match.black));
  const playing = new Set<string>();
  for (const { round, result, playedOn, ...names } of games) {
    const [white, black] = [playerOf.get(names.white), playerOf.get(names.black)];
    if (white === undefined || black === undefined || white === black) continue;
    playing.add(`${String(white)}/${String(round)}`).add(`${String(black)}/${String(round)}`);
    // Two players may meet twice on one evening. Each stored game stands for one on the page: the most alike first.
    const candidates = stored.get(meeting(round, white, black)) ?? [];
    const match =
      candidates.find((one) => one.white === white && one.result === result) ??
      candidates.find((one) => one.white === white) ??
      candidates[0];
    if (!match) {
      merge.added.push({ white, black, round, result, playedOn, fromEcf: 1 });
      continue;
    }
    candidates.splice(candidates.indexOf(match), 1);
    const wanted = match.white === white ? result : turned(result);
    const day = match.playedOn ?? playedOn;
    if (match.result !== wanted) merge.results++;
    if (match.result !== wanted || match.playedOn !== day || !match.fromEcf) {
      merge.changed.push({ id: match.id, result: wanted, playedOn: day });
    }
  }
  merge.clearedByes = byes.filter(({ player, round }) => playing.has(`${String(player)}/${String(round)}`));
  return merge;
}

function meeting(round: number | null, a: number, b: number): string {
  return [round, Math.min(a, b), Math.max(a, b)].join('/');
}

function turned(result: EcfGame['result']): EcfGame['result'] {
  return result === '1-0' ? '0-1' : result === '0-1' ? '1-0' : result;
}

function numberedRows(page: string): string[][] {
  return rows(page).filter(([first = '']) => /^\d+\.$/.test(first));
}

function rows(page: string): string[][] {
  return [...page.matchAll(/<tr[^>]*>(.*?)<\/tr>/gis)].map(([, row = '']) =>
    [...row.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gis)].map(([, cell = '']) =>
      plain(cell.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(),
    ),
  );
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', frac12: '½', eacute: 'é', rsquo: '’',
};

function plain(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal?: string, hex?: string, name?: string) => {
    if (name) return NAMED[name] ?? all;
    const code = decimal ? Number(decimal) : parseInt(hex ?? '', 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}
