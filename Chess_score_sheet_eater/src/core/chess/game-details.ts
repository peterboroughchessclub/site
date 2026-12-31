/**
 * When and where a game was played, and how it ended. The upload service uses this too, so it does
 * not load the rules of chess.
 */
import type { GameResult } from './game';

export interface GameDetails {
  /** Such as "2026-12-31". Empty if unknown, as is `event`. */
  readonly date: string;
  readonly event: string;
  readonly result: GameResult;
}

export const RESULTS: Readonly<Record<GameResult, string>> = {
  '*': 'Not known',
  '1-0': 'White won',
  '0-1': 'Black won',
  '1/2-1/2': 'Draw',
};

export const LONGEST_EVENT = 80;
const DATE = /^(1[89]|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const isDate = (value: unknown): value is string => typeof value === 'string' && DATE.test(value);
export const isResult = (value: unknown): value is GameResult => typeof value === 'string' && Object.hasOwn(RESULTS, value);

export function showDate(date: string): string {
  // At noon, because midnight in one time zone is the day before in another.
  return new Date(`${date}T12:00`).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** "31 Dec 2026, Club championship, White won", or nothing if all is unknown. */
export function listDetails({ date, event, result }: GameDetails): string {
  return [date && showDate(date), event, result !== '*' && RESULTS[result]].filter(Boolean).join(', ');
}
