import { expect, it } from 'vitest';
import { fixtures, nextRound, scanAddress } from '../src/core/fixtures';
import type { Competition, League, Match, Player } from '../src/core/types';

const match = (id: number, more: Partial<Match>): Match => ({
  id, competition: 1, white: 1, black: 2, result: 'UNPLAYED', fromEcf: 0, playedOn: '2027-01-14', round: 3, board: null, externalUrl: '', notes: '', ...more,
});
const competition = (id: number, isActive: 0 | 1) => ({ id, isActive, name: 'Div 1 & 2' }) as Competition;
const league = {
  competitions: [competition(1, 1), competition(2, 0)],
  matches: [
    match(1, { board: 2 }), match(2, { board: 1 }), match(3, { playedOn: '2027-01-06' }), match(4, { playedOn: '2027-01-07' }),
    match(5, { playedOn: null }), match(6, { competition: 2 }), match(7, { result: '1-0', round: 2 }),
  ],
} as League;

it('shows games that wait for a result, until a week after their day', () => {
  expect(fixtures(league, '2027-01-14').map(({ id }) => id)).toEqual([4, 2, 1]);
});

it('goes on after the last round that was played', () => {
  expect(nextRound(league, 1)).toBe(3);
  expect(nextRound(league, 2)).toBe(1);
});

it('gives the scanner what is known about the game', () => {
  const [white, black] = [{ firstName: 'Florian', lastName: 'B.' }, { firstName: 'Özer', lastName: 'Ö.' }] as [Player, Player];
  // The score sheet reader has a test for the same address: tests/core/given-game.test.ts
  expect(scanAddress(match(1, { result: '0.5-0.5' }), competition(1, 1), white, black)).toBe(
    '/Chess_score_sheet_eater/scan/#white=Florian+B.&black=%C3%96zer+%C3%96.&event=Div+1+%26+2&date=2027-01-14&round=3&result=1%2F2-1%2F2',
  );
  expect(scanAddress(match(1, {}), competition(1, 1), white, black, 'ready')).toMatch(/&photo=ready$/);
});
