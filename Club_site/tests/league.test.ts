import { describe, expect, it } from 'vitest';
import { isDay, lastMonths, showDay, today } from '../src/core/days';
import { bestPairs, proposeRound, USUAL_WEIGHTS } from '../src/core/pairing';
import { division, isPlaying, lastLeagueGames, membership, performance, ratingChanges, ratingOn, roundHalfEven } from '../src/core/ratings';
import { crossTable, standings } from '../src/core/standings';
import type { Competition, League, Match, Player, Ratings, Result, SpecialKind } from '../src/core/types';

const player = (id: number): Player => ({
  id, firstName: 'P', lastName: String.fromCharCode(64 + id), ecfCode: null, isActive: 1, memberClass: '', memberExpires: null, recordStatus: '',
});
const competition = (id: number, more: Partial<Competition> = {}): Competition => ({
  id, name: `C${String(id)}`, kind: 'LEAGUE', timeControl: 'CLASSICAL', season: '', startDate: null, endDate: '2026-12-31', location: '',
  externalUrl: '', description: '', previousSeason: null, isActive: 1, ...more,
});
type Game = [round: number, white: number, black: number, result: Result];
const games = (id: number, ...list: Game[]): Match[] =>
  list.map(([round, white, black, result], i) => ({
    id: id * 100 + i, competition: id, white, black, result, round, fromEcf: 0, playedOn: '2026-10-08', board: null, externalUrl: '', notes: '',
  }));
const league = (count: number, matches: Match[], more: Partial<League> = {}): League => ({
  players: Array.from({ length: count }, (_, i) => player(i + 1)), competitions: [competition(1)], matches, specials: [], entrants: [], teamMatches: [], nights: [], ...more,
});
const special = (player: number, round: number, kind: SpecialKind) => ({ competition: 1, player, round, kind });

describe('standings', () => {
  it('goes by points, then fewest games, then wins, then the name', () => {
    const table = standings(
      league(5, games(1, [1, 1, 2, '1-0'], [2, 3, 2, '0.5-0.5'], [3, 2, 3, '0.5-0.5'], [4, 4, 5, 'UNPLAYED']), {
        specials: [special(4, 1, 'CW')],
        entrants: [{ competition: 1, player: 5 }],
      }),
      1,
    );
    expect(table.map(({ player, points, played }) => [player.id, points, played])).toEqual([[4, 1, 0], [1, 1, 1], [3, 1, 2], [2, 1, 3], [5, 0, 0]]);
  });

  it('shows a game rather than a bye left behind, and rates only after four rated games', () => {
    const ratings: Ratings = { 1: { STANDARD: [['2026-01-01', 1500, 'A']] }, 2: { STANDARD: [['2026-01-01', 1600, 'A'], ['2027-06-01', 9999, 'A']] } };
    const list = league(2, games(1, [1, 1, 2, '1-0'], [2, 2, 1, '0.5-0.5'], [3, 1, 2, '0-1']), { specials: [special(1, 1, 'B'), special(1, 4, 'L')] });
    const table = crossTable(list, competition(1), ratings, '2027-01-01');
    expect(table.rounds).toEqual([1, 2, 3, 4]);
    const row = table.rows.find(({ player }) => player.id === 1);
    expect(row).toMatchObject({ rating: 1500, performance: null });
    expect(row?.cells.map((cells) => cells.map((cell) => (cell.type === 'game' ? cell.outcome : cell.type)))).toEqual([['win'], ['draw'], ['loss'], ['special']]);
    list.matches.push(...games(1, [5, 1, 2, '0.5-0.5']));
    expect(crossTable(list, competition(1), ratings, '').rows.find(({ player }) => player.id === 1)?.performance).toBe(1600);
  });

  it('shows both games of someone who played twice in a round, and not a bye left behind', () => {
    const list = league(3, games(1, [1, 1, 2, '1-0'], [1, 3, 1, '1-0'], [2, 1, 2, '1-0']), { specials: [special(1, 1, 'C')] });
    const { rows } = crossTable(list, competition(1), {}, '2027-01-01');
    const first = rows.find(({ player }) => player.id === 1)?.cells[0];
    expect(first?.map((cell) => cell.type === 'game' && [cell.opponent.id, cell.outcome])).toEqual([[2, 'win'], [3, 'loss']]);
    expect(rows.find(({ player }) => player.id === 3)?.cells.map(({ length }) => length)).toEqual([1, 0]);
  });
});

describe('pairing', () => {
  const pair = (list: League, attending: number[], type: keyof typeof USUAL_WEIGHTS = 'weighted-round-robin') => {
    const { boards, bye, total } = proposeRound(list, { ...competition(1), previousSeason: 2 }, attending, { type, weights: USUAL_WEIGHTS[type] });
    return { boards: boards.map(({ white, black }) => [white.id, black.id]), bye: bye?.id ?? null, total };
  };

  it('prefers players who have not met', () => {
    const list = league(4, games(1, [1, 1, 2, '1-0'], [1, 3, 4, '1-0'], [2, 1, 3, '1-0'], [2, 2, 4, '1-0']));
    const { boards, total } = pair(list, [1, 2, 3, 4]);
    expect(boards.map((board) => board.toSorted())).toEqual([[1, 4], [2, 3]]);
    expect(total).toBe(2004);
  });

  it('pairs neighbours in a swiss', () => {
    const list = league(4, [], { specials: [special(1, 1, 'CW'), special(2, 1, 'W'), special(3, 1, 'C'), special(4, 1, 'L')] });
    expect(pair(list, [4, 3, 2, 1], 'weighted-swiss').boards).toEqual([[1, 2], [3, 4]]);
  });

  it('leaves out the lowest who was never left out', () => {
    const list = league(3, [], { entrants: [1, 2, 3].map((id) => ({ competition: 1, player: id })), specials: [] });
    expect(pair(list, [1, 2, 3]).bye).toBe(3);
    list.specials.push(special(3, 1, 'B'));
    expect(pair(list, [1, 2, 3]).bye).toBe(2);
    list.specials[0] = special(3, 1, 'R');
    expect(pair(list, [1, 2, 3]).bye).not.toBe(3);
  });

  it('evens out the colours: between the two, over the season, then last season', () => {
    expect(pair(league(2, games(1, [1, 1, 2, '1-0'])), [1, 2]).boards).toEqual([[2, 1]]);
    expect(pair(league(3, games(1, [1, 1, 3, '1-0'])), [1, 2]).boards).toEqual([[2, 1]]);
    expect(pair(league(2, games(2, [1, 1, 2, '1-0'])), [1, 2]).boards).toEqual([[2, 1]]);
    expect(pair(league(2, []), [1, 2]).boards).toEqual([[1, 2]]);
  });

  it('finds the best of all rounds, where taking the best pair first would not', () => {
    const weights = [[0, 10, 9, 0], [10, 0, 0, 9], [9, 0, 0, 1], [0, 9, 1, 0]];
    expect(bestPairs(weights)).toEqual({ total: 18, chosen: [[0, 2], [1, 3]] });
  });

  it('refuses more players than it can search', () => {
    expect(() => pair(league(17, []), Array.from({ length: 17 }, (_, i) => i + 1))).toThrow('At most 16');
  });
});

describe('ratings and memberships', () => {
  const ratings: Ratings = { 1: { STANDARD: [['2026-01-01', 1500, ''], ['2026-03-01', 1550, '']] }, 2: { STANDARD: [['2026-03-01', 1700, '']] } };

  it('takes the rating in force on the day', () => {
    expect(['2025-12-31', '2026-02-28', '2026-03-01'].map((day) => ratingOn(ratings, 1, day, 'STANDARD'))).toEqual([null, 1500, 1550]);
  });

  it('lists changes, highest first, and a new rating without a change', () => {
    expect(ratingChanges([player(1), player(2), player(3)], ratings, '2026-02-01', '2026-04-01')).toMatchObject([
      { rating: 1700, change: null }, { rating: 1550, change: 50 },
    ]);
  });

  it('limits a performance without a loss or without a point', () => {
    expect([performance([1500], 1), performance([1500], 0), performance([1500, 1500], 1), performance([], 0)]).toEqual([2300, 700, 1500, null]);
  });

  it('knows who still plays, by league games only', () => {
    const list = league(2, games(1, [1, 1, 2, '1-0']));
    expect(isPlaying(player(1), lastLeagueGames(list).get(1), '2027-10-08')).toBe(true);
    expect(isPlaying(player(1), lastLeagueGames(list).get(1), '2027-10-09')).toBe(false);
    list.competitions = [competition(1, { kind: 'TOURNAMENT' })];
    expect(lastLeagueGames(list).size).toBe(0);
  });

  it('knows the division from the name', () => {
    expect(['26/27 Div 2 Winter', 'Division 1', 'Silver Queen'].map((name) => division(competition(1, { name })))).toEqual(['Div 2', 'Div 1', null]);
  });

  it('warns before a membership ends, and does not call unknown expired', () => {
    const state = (memberExpires: string | null) => membership({ ...player(1), memberExpires }, '2027-01-01');
    expect([null, '2026-12-31', '2027-01-01', '2027-03-02', '2027-03-03'].map(state)).toEqual(['unknown', 'lapsed', 'expiring', 'expiring', 'current']);
  });
});

it('knows real days, and the day at the club', () => {
  expect(['2028-02-29', '2027-02-29', '2027-1-1', 7].map(isDay)).toEqual([true, false, false, false]);
  expect(today(new Date('2026-06-30T23:30:00Z'))).toBe('2026-07-01');
  expect([0.5, 1.5, 2.4, -0.5].map(roundHalfEven).map(Math.abs)).toEqual([0, 2, 2, 0]);
  expect([showDay('2026-07-01'), showDay('2026-07-01', 'long'), showDay('2026-07-01', 'month')]).toEqual(['1 Jul 2026', '1 July 2026', 'Jul 2026']);
  expect(lastMonths('2027-01-31')).toEqual({ from: '2026-10-01', to: '2027-01-31' });
});
