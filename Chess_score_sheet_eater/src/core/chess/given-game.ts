import type { GameResult } from './game';
import { isDate, isResult, LONGEST_EVENT } from './game-details';

/**
 * A game whose players are known before its sheet is scanned. The club's fixtures link to the scanner with them after
 * the # of the address, which browsers never send anywhere. Anyone can write such a link, so everything is checked.
 */
export interface GivenGame {
  tags: Record<string, string>;
  result: GameResult;
  /** `ready`: it was taken already and waits on this device. `camera`: to be taken now. */
  photo: 'ready' | 'camera' | null;
}

const LONGEST_NAME = 100;

export function givenGame(hash: string): GivenGame | null {
  const given = new URLSearchParams(hash.replace(/^#/, ''));
  const read = (name: string, most: number) =>
    [...(given.get(name) ?? '').replace(/[\p{C}\p{Zl}\p{Zp}<>]+/gu, ' ').trim()].slice(0, most).join('');
  const [white, black] = [read('white', LONGEST_NAME), read('black', LONGEST_NAME)];
  if (!white || !black) return null;
  const [event, date, round, result] = [read('event', LONGEST_EVENT), read('date', 10), read('round', 3), read('result', 7)];
  const photo = given.get('photo');
  return {
    tags: {
      White: white,
      Black: black,
      ...(event && { Event: event }),
      ...(isDate(date) && { Date: date.replaceAll('-', '.') }),
      ...(/^\d+$/.test(round) && { Round: round }),
    },
    result: isResult(result) ? result : '*',
    photo: photo === 'ready' || photo === 'camera' ? photo : null,
  };
}
