import { addDays } from './days';
import type { Competition, League, Match, Player, RatingKind, Ratings } from './types';

const ACTIVE_DAYS = 365;
const EXPIRES_SOON_DAYS = 60;
/** Further than this from the average opponent a performance says nothing. FIDE has the same limit. */
const MOST_DIFFERENCE = 800;

/** The rating in force on a day: that of the last month published by then. */
export function ratingOn(ratings: Ratings, player: number, day: string | null, kind: RatingKind): number | null {
  if (!day) return null;
  return ratings[player]?.[kind]?.findLast(([month]) => month <= day)?.[1] ?? null;
}

export function ratingKind({ timeControl }: Competition): RatingKind {
  if (timeControl === 'CLASSICAL') return 'STANDARD';
  return timeControl === 'RAPID' ? 'RAPID' : 'BLITZ';
}

/** The rating at which `score` is what one expects against these opponents. */
export function performance(opponents: number[], score: number): number | null {
  const count = opponents.length;
  if (count === 0) return null;
  const average = opponents.reduce((sum, rating) => sum + rating, 0) / count;
  if (score <= 0) return roundHalfEven(average - MOST_DIFFERENCE);
  if (score >= count) return roundHalfEven(average + MOST_DIFFERENCE);
  let low = Math.min(...opponents) - 1000;
  let high = Math.max(...opponents) + 1000;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    const expected = opponents.reduce((sum, rating) => sum + 1 / (1 + 10 ** ((rating - middle) / 400)), 0);
    if (expected < score) low = middle;
    else high = middle;
  }
  return roundHalfEven((low + high) / 2);
}

/** Each player's rating on `end` and how it moved since `start`, highest first. `change` is null for a new rating. */
export function ratingChanges(players: Player[], ratings: Ratings, start: string, end: string) {
  return players
    .flatMap((player) => {
      const rating = ratingOn(ratings, player.id, end, 'STANDARD');
      const before = ratingOn(ratings, player.id, start, 'STANDARD');
      return rating === null ? [] : [{ player, rating, before, change: before === null ? null : rating - before }];
    })
    .sort((a, b) => b.rating - a.rating || byName(a.player, b.player));
}

/** Each player's last league game. */
export function lastLeagueGames({ competitions, matches }: League): Map<number, Match> {
  const leagues = new Set(competitions.filter(({ kind }) => kind === 'LEAGUE').map(({ id }) => id));
  const last = new Map<number, Match>();
  for (const match of matches) {
    const { competition, white, black, result, playedOn } = match;
    if (!playedOn || result === 'UNPLAYED' || !leagues.has(competition)) continue;
    for (const player of [white, black]) if (playedOn > (last.get(player)?.playedOn ?? '')) last.set(player, match);
  }
  return last;
}

export function isPlaying(player: Player, lastGame: Match | undefined, today: string): boolean {
  return player.isActive === 1 && (lastGame?.playedOn ?? '') >= addDays(today, -ACTIVE_DAYS);
}

/** "Div 1" and so on, from the name. */
export function division(competition: Competition | undefined): string | null {
  const number = /\bDiv(?:ision)?\s*(\d+)\b/i.exec(competition?.name ?? '')?.[1];
  return number ? `Div ${number}` : null;
}

/** Not known is not the same as expired. */
export function membership({ memberExpires }: Player, today: string): 'current' | 'expiring' | 'lapsed' | 'unknown' {
  if (!memberExpires) return 'unknown';
  if (memberExpires < today) return 'lapsed';
  return memberExpires <= addDays(today, EXPIRES_SOON_DAYS) ? 'expiring' : 'current';
}

export function byName(a: Player, b: Player): number {
  return compare(a.lastName, b.lastName) || compare(a.firstName, b.firstName);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** As Python rounds, so that the numbers are those of the earlier website. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  if (value - floor !== 0.5) return Math.round(value);
  return floor % 2 === 0 ? floor : floor + 1;
}
