import { describe, expect, it } from 'vitest';
import { updateSome } from '../server/ecf-update';
import { nextThursday, questionFor, roundsSoFar } from '../src/core/club-night';
import { readTeamMatches, TEAM_MATCHES_URL } from '../src/core/team-matches';
import type { League } from '../src/core/types';
import { NOW, service } from './service';

const answer = (...data: string[][]) => JSON.stringify([{ title: 'Peterborough Fixtures ', header: ['Home Team', 'Result', 'Away Team', 'Date', 'Time', 'Event', 'Organisation', 'Status'], data }]);

describe('team matches from the ECF', () => {
  it('are those to come, without what stands behind the names', () => {
    expect(readTeamMatches(answer(
      ['Peterborough A 1', '0 - 5', 'Cambridge 1', 'Thu 10 Sep 26', '19:30', 'Cambs Division 1', 'x', 'OV'],
      ['Peterborough C 3N', '0 - 0', 'New England 3N', 'Thu 14 Jan 27', '19:30', 'Cambs Division 3 (North)', 'x', 'OU'],
      ['St Neots U3A 7N', '0 - 0', 'Peterborough D F7', 'Mon 1 Mar 27', ' ', 'Cup', 'x', 'OU'],
      ['Cambridge FKO', '0 - 0', 'Peterborough ', 'Wed 13 Jan 27', '19:30', 'Cup', 'x', 'OU'],
      [' ', '0 - 0', 'Peterborough D F7', 'Mon 10 Aug 27', ' ', 'Cup', 'x', 'OU'],
      ['Peterborough D F7', '0 - 0', 'St Neots F7', 'Mon 10 Jun 30', '19:30', 'Cup', 'x', 'OU'],
      ['Cambridge FKO', '0 - 0', 'Peterborough ', 'Wed 13 Jan 27', '19:30', 'Cup', 'x', 'OU'],
    ), '2027-01-02').map(({ home, away, playedOn, startsAt }) => [home, away, playedOn, startsAt])).toEqual([
      ['Peterborough C', 'New England', '2027-01-14', '19:30'], ['St Neots U3A', 'Peterborough D', '2027-03-01', null], ['Cambridge', 'Peterborough', '2027-01-13', '19:30'],
    ]);
  });

  it('are refused if the answer is not understood', () => {
    for (const wrong of ['<html>', '{}', '[]', answer(), answer().replace('Away', 'Other'), '[{"title":"ERROR: found 0 events"}]']) {
      expect(() => readTeamMatches(wrong, '2027-01-02')).toThrow(/ECF/);
    }
  });

  it('replace the ones from before, but not those added by hand, and stay when an update fails', async () => {
    const { helper, call, pages, env, fetchPage, asked } = await service();
    const row = (home: string, day: string) => [home, '0 - 0', 'Ely 1', day, '19:30', 'Div 1', 'x', 'OU'];
    const shown = async () => ((await call('GET', '/league')).data as League).teamMatches.map(({ home, playedOn }) => `${home} ${playedOn}`);
    await helper('POST', '/edit/teamMatches', { home: 'Friends', away: 'Us', playedOn: '2027-01-10' });
    pages.set(TEAM_MATCHES_URL, answer(row('Peterborough A 1', 'Wed 20 Jan 27')));
    expect((await helper('PUT', '/edit/teamMatches')).data).toEqual({ teamMatches: 1 });
    pages.set(TEAM_MATCHES_URL, answer(row('Peterborough A 1', 'Wed 27 Jan 27')));
    await updateSome(env, fetchPage, NOW);
    expect(asked).toHaveLength(1);
    await updateSome(env, fetchPage, new Date(NOW.getTime() + 25 * 3_600_000));
    expect(asked).toHaveLength(2);
    expect(await shown()).toEqual(['Friends 2027-01-10', 'Peterborough A 2027-01-27']);
    pages.set(TEAM_MATCHES_URL, 403);
    expect((await helper('PUT', '/edit/teamMatches')).status).toBe(502);
    expect((await helper('GET', '/edit/teamMatches')).data.ecfProblem).toContain('403');
    expect(await shown()).toHaveLength(2);
  });
});

it('asks about the next Thursday', () => {
  expect(['2027-01-02', '2027-01-07', '2027-01-08'].map(nextThursday)).toEqual(['2027-01-07', '2027-01-07', '2027-01-14']);
  expect(questionFor('2027-01-14')).toBe('Who is coming on Thursday 14 January?');
});

describe('a poll that fills in fixtures', () => {
  async function night() {
    const all = await service();
    for (const firstName of ['Ann', 'Ben', 'Cat', 'Dan', 'Eve']) await all.helper('POST', '/edit/players', { firstName, lastName: 'Lee' });
    for (const name of ['Div 1', 'Div 2']) await all.helper('POST', '/edit/competitions', { name });
    await all.helper('PUT', '/edit/competitions/1/entrants', { players: [1, 2, 3, 4] });
    await all.helper('PUT', '/edit/competitions/2/entrants', { players: [4, 5] });
    const { token } = (await all.helper('POST', '/edit/polls', { title: 'Thursday', day: '2027-01-14', competitions: [1, 2], options: ['Yes, 6–7pm', 'Yes, 7–8pm', 'Playing in a match'] })).data;
    const vote = (name: string, choice: number, phone: string) => all.call('PUT', `/vote/${token}`, { name, choice, device: phone.repeat(32) });
    const league = async () => (await all.call('GET', '/league')).data as League;
    const games = async (today = '2027-01-14') =>
      roundsSoFar(await league(), today).map(({ competition, matches, waiting }) => [competition.name, matches.map(({ white, black }) => [white, black].sort()), waiting?.firstName ?? null]);
    return { ...all, vote, league, games };
  }

  it('changes the games with every answer, and leaves out who is in a match', async () => {
    const { vote, games, league } = await night();
    expect(await games()).toEqual([]);
    await vote('Ann L.', 0, '1');
    expect(await games()).toEqual([['Div 1', [], 'Ann']]);
    await vote('Ben L.', 1, '2');
    expect(await games()).toEqual([['Div 1', [[1, 2]], null]]);
    await vote('Ben L.', 2, '2');
    await vote('Cat L.', 0, '3');
    expect(await games()).toEqual([['Div 1', [[1, 3]], null]]);
    // In both divisions: one game, in the first.
    await vote('Dan L.', 0, '4');
    await vote('Eve L.', 0, '5');
    await vote('Nobody', 0, '6');
    expect((await league()).nights).toEqual([{ poll: 1, day: '2027-01-14', competitions: [1, 2], coming: [1, 3, 4, 5] }]);
    expect((await games()).map(([name, , waiting]) => [name, typeof waiting])).toEqual([['Div 1', 'string'], ['Div 2', 'string']]);
    expect(await games('2027-01-15')).toEqual([]);
  });

  it('stops when someone saves the round, and says nothing about the other answers', async () => {
    const { vote, games, helper, call } = await night();
    await vote('Ann L.', 0, '1');
    await vote('Ben L.', 0, '2');
    await vote('Stranger', 2, '3');
    expect((await call('GET', '/league')).data.nights[0].coming).toEqual([1, 2]);
    expect(JSON.stringify((await call('GET', '/league')).data)).not.toMatch(/Stranger|Playing|token/);
    await helper('PUT', '/edit/competitions/1/fixtures', { round: 1, playedOn: '2027-01-14', games: [{ white: 2, black: 1 }] });
    expect(await games()).toEqual([]);
    await helper('PUT', '/edit/polls/1', { competitions: [], day: null });
    expect((await call('GET', '/league')).data.nights).toEqual([]);
  });

  it('does not pair more players than it can', async () => {
    const { league } = await night();
    const all = await league();
    const ids = Array.from({ length: 17 }, (_, i) => i + 1);
    const many = { ...all, players: ids.map((id) => ({ ...all.players[0], id })), entrants: ids.map((player) => ({ competition: 1, player })), nights: [{ poll: 1, day: '2027-01-14', competitions: [1], coming: ids }] } as League;
    expect(roundsSoFar(many, '2027-01-01')).toMatchObject([{ matches: [], tooMany: 17 }]);
  });
});
