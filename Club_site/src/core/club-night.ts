import { addDays } from './days';
import { nextRound } from './fixtures';
import { MOST_PLAYERS, proposeRound, USUAL_WEIGHTS } from './pairing';
import { participants } from './standings';
import type { Competition, League, Match, Player } from './types';

/** The answers of a new poll. Only those that `isYes` finds lead to a game. */
export const CLUB_NIGHT_ANSWERS = ['Yes, 6–7pm', 'Yes, 7–8pm', 'Not available', 'Playing in a match', 'I’m not sure yet'];

export const isYes = (answer: string) => /^(yes|attending)\b/i.test(answer);

/** What a poll asks if nobody typed a question. */
export function questionFor(day: string): string {
  const shown = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T00:00Z`));
  return `Who is coming on ${shown.replace(',', '')}?`;
}

/** The club's evening: the first Thursday from this day on. */
export function nextThursday(day: string): string {
  return addDays(day, (4 - new Date(`${day}T00:00Z`).getUTCDay() + 7) % 7);
}

export interface RoundSoFar {
  competition: Competition;
  day: string;
  /** Not stored anywhere, so their ids are negative. */
  matches: Match[];
  /** Has no opponent yet. */
  waiting: Player | null;
  /** How many are coming, if that is more than can be paired. */
  tooMany: number | null;
}

/**
 * The games that the answers to a poll lead to, until someone saves the round. Every browser works them out from the
 * same data by the same rules, so everyone sees the same games.
 */
export function roundsSoFar(league: League, today: string): RoundSoFar[] {
  const rounds: RoundSoFar[] = [];
  for (const { day, competitions, coming } of league.nights) {
    if (day < today) continue;
    const left = new Set(coming);
    for (const id of competitions) {
      const competition = league.competitions.find((one) => one.id === id);
      const isDone = league.matches.some((match) => match.competition === id && match.playedOn === day)
        || rounds.some((round) => round.competition.id === id && round.day === day);
      if (!competition || isDone) continue;
      const attending = participants(league, id).map((player) => player.id).filter((player) => left.has(player));
      if (attending.length === 0) continue;
      // Someone in two divisions plays one game.
      for (const player of attending) left.delete(player);
      if (attending.length > MOST_PLAYERS) {
        rounds.push({ competition, day, matches: [], waiting: null, tooMany: attending.length });
        continue;
      }
      const type = 'weighted-round-robin';
      const { boards, bye } = proposeRound(league, competition, attending, { type, weights: USUAL_WEIGHTS[type] });
      const matches = boards.map(({ white, black }, i): Match => ({
        id: -(rounds.length * 100 + i + 1), competition: id, white: white.id, black: black.id, result: 'UNPLAYED', fromEcf: 0,
        playedOn: day, round: nextRound(league, id), board: i + 1, externalUrl: '', notes: '',
      }));
      rounds.push({ competition, day, matches, waiting: bye, tooMany: null });
    }
  }
  return rounds.sort((a, b) => a.day.localeCompare(b.day));
}
