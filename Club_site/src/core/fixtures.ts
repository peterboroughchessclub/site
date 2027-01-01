import { addDays } from './days';
import type { Competition, League, Match, Player } from './types';

/** So that a sheet can still be scanned from here in the week after the game. */
const DAYS_AFTER = 7;
/** Where the score sheet reader is, on the same website. */
export const SCANNER = '/Chess_score_sheet_eater/scan/';

/** Games of running competitions that wait for a result. The next day first, then by board. */
export function fixtures({ competitions, matches }: League, today: string): Match[] {
  const running = new Set(competitions.filter(({ isActive }) => isActive === 1).map(({ id }) => id));
  return matches
    .filter(({ competition, result, playedOn }) => running.has(competition) && result === 'UNPLAYED' && playedOn !== null && playedOn >= addDays(today, -DAYS_AFTER))
    .sort(inOrder);
}

export const inOrder = (a: Match, b: Match) =>
  (a.playedOn ?? '').localeCompare(b.playedOn ?? '') || (a.round ?? 0) - (b.round ?? 0) || (a.board ?? 0) - (b.board ?? 0) || a.id - b.id;

/** After the last round in which someone played. Saving a round again before that replaces it. */
export function nextRound({ matches }: League, competition: number): number {
  return Math.max(0, ...matches.filter((match) => match.competition === competition && match.result !== 'UNPLAYED').map(({ round }) => round ?? 0)) + 1;
}

/** Opens the scanner with what is known filled in. The reader's `given-game.ts` reads it, and says what `photo` means. */
export function scanAddress(match: Match, competition: Competition, white: Player, black: Player, photo?: 'ready' | 'camera'): string {
  const nameOf = ({ firstName, lastName }: Player) => `${firstName} ${lastName}`.trim();
  const given = new URLSearchParams({ white: nameOf(white), black: nameOf(black), event: competition.name });
  if (match.playedOn) given.set('date', match.playedOn);
  if (match.round !== null) given.set('round', String(match.round));
  if (match.result !== 'UNPLAYED') given.set('result', match.result === '0.5-0.5' ? '1/2-1/2' : match.result);
  if (photo) given.set('photo', photo);
  return `${SCANNER}#${given.toString()}`;
}
