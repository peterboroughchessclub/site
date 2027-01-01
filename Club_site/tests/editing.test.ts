import { describe, expect, it } from 'vitest';
import { service } from './service';

async function withLeague() {
  const all = await service();
  for (const firstName of ['Ann', 'Bob', 'Cat', 'Dan']) await all.helper('POST', '/edit/players', { firstName, lastName: 'X' });
  await all.helper('POST', '/edit/competitions', { name: 'Div 1' });
  await all.helper('POST', '/edit/matches', { competition: 1, white: 1, black: 2, round: 1, result: '1-0' });
  await all.helper('POST', '/edit/matches', { competition: 1, white: 3, black: 1, round: 2 });
  const league = async () => (await all.call('GET', '/league')).data;
  return { ...all, league };
}

describe('editing', () => {
  it('shows a change at once, although answers are kept ready', async () => {
    const { helper, league, sql } = await withLeague();
    expect((await league()).players).toHaveLength(4);
    sql.exec("UPDATE players SET firstName = 'Zed' WHERE id = 1");
    expect((await league()).players[0].firstName).toBe('Ann');
    await helper('PUT', '/edit/players/1', { firstName: 'Anna' });
    expect((await league()).players[0]).toMatchObject({ id: 1, firstName: 'Anna', lastName: 'X.' });
  });

  it('saves a round of fixtures, and replaces only what nobody played', async () => {
    const { helper, league } = await withLeague();
    const save = (body: object) => helper('PUT', '/edit/competitions/1/fixtures', body);
    const round = { round: 2, playedOn: '2027-01-14' };
    expect((await save({ ...round, games: [{ white: 1, black: 2 }, { white: 2, black: 3 }] })).status).toBe(400);
    expect((await save({ ...round, games: [] })).status).toBe(400);
    expect((await save({ ...round, games: [{ white: 1, black: 99 }] })).status).toBeGreaterThanOrEqual(400);
    expect((await league()).matches).toHaveLength(2);
    expect((await save({ ...round, games: [{ white: 2, black: 1 }, { white: 4, black: 3 }] })).status).toBeLessThan(300);
    const saved = (await league()).matches.filter((match: { round: number }) => match.round === 2);
    expect(saved).toMatchObject([{ white: 2, black: 1, board: 1, playedOn: '2027-01-14', result: 'UNPLAYED' }, { white: 4, black: 3, board: 2 }]);
    await save({ round: 1, playedOn: '2027-01-14', games: [{ white: 3, black: 4 }] });
    expect((await league()).matches.filter((match: { round: number }) => match.round === 1)).toHaveLength(2);
  });

  it('does not keep an answer that was put together while something changed', async () => {
    const { env, helper, call, league } = await withLeague();
    await helper('PUT', '/edit/players/1', { firstName: 'Anna' });
    const { prepare } = env.DB;
    let isFirst = true;
    env.DB.prepare = (text) => {
      const statement = prepare(text);
      if (!text.startsWith('INSERT OR REPLACE') || !isFirst) return statement;
      isFirst = false;
      // The change comes after reading and before storing.
      return { ...statement, bind: (...values) => ({ ...statement.bind(...values), run: async () => {
        await helper('PUT', '/edit/players/1', { firstName: 'Late' });
        return statement.bind(...values).run();
      } }) };
    };
    await call('GET', '/league');
    expect((await league()).players.some(({ firstName }: { firstName: string }) => firstName === 'Late')).toBe(true);
  });

  it('explains what is wrong with a form', async () => {
    const { helper } = await withLeague();
    const wrong: [string, unknown, number][] = [
      ['/edit/players', { firstName: 'Eve' }, 400],
      ['/edit/players', { firstName: 'Eve', lastName: 'X', ecfCode: '12' }, 400],
      ['/edit/competitions', { name: 'A', startDate: '2026-02-31' }, 400],
      ['/edit/competitions', { name: 'A', startDate: '2026-03-01', endDate: '2026-02-01' }, 400],
      ['/edit/competitions', { name: 'A', externalUrl: 'javascript:alert(1)' }, 400],
      ['/edit/matches', { competition: 1, white: 1, black: 1 }, 400],
      ['/edit/matches', { competition: 1, white: 1, black: 99 }, 409],
      ['/edit/news', { title: 'A', slug: 'Not OK', publishedOn: '2026-01-01' }, 400],
    ];
    for (const [path, body, status] of wrong) {
      const answer = await helper('POST', path, body);
      expect([path, answer.status]).toEqual([path, status]);
      expect(answer.data.message).toBeTruthy();
    }
    expect((await helper('PUT', '/edit/competitions/1', { previousSeason: 1 })).status).toBe(400);
    expect((await helper('PUT', '/edit/players/99', { notes: 'x' })).status).toBe(404);
    expect((await helper('DELETE', '/edit/toString/1')).status).toBe(404);
  });

  it('takes an ECF code once, in capitals, and none any number of times', async () => {
    const { helper, league } = await withLeague();
    await helper('PUT', '/edit/players/1', { ecfCode: '356372j' });
    await helper('PUT', '/edit/players/2', { ecfCode: '' });
    expect((await league()).players.map(({ ecfCode }: { ecfCode: string }) => ecfCode)).toEqual(['356372J', null, null, null]);
    expect((await helper('PUT', '/edit/players/2', { ecfCode: '356372J' })).status).toBe(409);
  });

  it('does not delete a player who has played', async () => {
    const { helper, league } = await withLeague();
    expect((await helper('DELETE', '/edit/players/1')).status).toBe(409);
    expect((await helper('DELETE', '/edit/players/4')).status).toBe(204);
    expect((await league()).players).toHaveLength(3);
  });

  it('deletes a competition with its games', async () => {
    const { helper, league } = await withLeague();
    await helper('DELETE', '/edit/competitions/1');
    expect(await league()).toMatchObject({ competitions: [], matches: [] });
  });
});

describe('the results table', () => {
  it('saves results and byes together', async () => {
    const { helper, league } = await withLeague();
    await helper('PUT', '/edit/competitions/1/grid', {
      games: [{ id: 2, result: '0.5-0.5' }],
      specials: [{ player: 2, round: 2, kind: 'B' }],
    });
    const { matches, specials } = await league();
    expect(matches.map(({ id, result }: { id: number; result: string }) => [id, result])).toEqual([[1, '1-0'], [2, '0.5-0.5']]);
    expect(specials).toEqual([{ competition: 1, player: 2, round: 2, kind: 'B' }]);
  });

  it('changes and clears a bye, also of someone who has nothing else', async () => {
    const { helper, league } = await withLeague();
    const grid = (...specials: unknown[]) => helper('PUT', '/edit/competitions/1/grid', { specials });
    await helper('PUT', '/edit/competitions/1/entrants', { players: [4] });
    await grid({ player: 4, round: 1, kind: 'B' });
    await helper('PUT', '/edit/competitions/1/entrants', { players: [] });
    await grid({ player: 4, round: 1, kind: 'CW' });
    expect((await league()).specials).toMatchObject([{ player: 4, kind: 'CW' }]);
    await grid({ player: 4, round: 1, kind: null }, { player: 4, round: 2, kind: 'R' });
    expect((await league()).specials).toMatchObject([{ player: 4, round: 2, kind: 'R' }]);
  });

  it('gives no bye to someone who played that round or is not in the competition', async () => {
    const { helper, league } = await withLeague();
    await helper('PUT', '/edit/competitions/1/grid', {
      specials: [{ player: 1, round: 1, kind: 'B' }, { player: 4, round: 1, kind: 'B' }],
    });
    expect((await league()).specials).toEqual([]);
  });

  it('leaves official results and other competitions alone', async () => {
    const { helper, league, sql } = await withLeague();
    await helper('POST', '/edit/competitions', { name: 'Div 2' });
    sql.exec('UPDATE matches SET fromEcf = 1 WHERE id = 1');
    await helper('PUT', '/edit/competitions/1/grid', { games: [{ id: 1, result: '0-1' }] });
    await helper('PUT', '/edit/competitions/2/grid', { games: [{ id: 2, result: '0-1' }] });
    await helper('PUT', '/edit/matches/1', { result: '0-1', notes: 'Fine game' });
    expect((await league()).matches).toMatchObject([{ id: 1, result: '1-0', notes: 'Fine game' }, { id: 2, result: 'UNPLAYED' }]);
  });

  it('dates games one at a time and by the round', async () => {
    const { helper, league } = await withLeague();
    await helper('PUT', '/edit/competitions/1/dates', {
      games: [{ id: 1, playedOn: '2026-09-10' }, { id: 2, playedOn: '2026-09-17' }],
      rounds: [{ round: 2, playedOn: '2026-09-24' }],
    });
    const dates = async () => Object.fromEntries((await league()).matches.map((m: { id: number; playedOn: string }) => [m.id, m.playedOn]));
    expect(await dates()).toEqual({ 1: '2026-09-10', 2: '2026-09-24' });
    await helper('PUT', '/edit/competitions/1/dates', { games: [{ id: 1, playedOn: null }] });
    expect(await dates()).toEqual({ 1: null, 2: '2026-09-24' });
  });
});

describe('news and templates', () => {
  it('shows a draft only to people who signed in', async () => {
    const { helper, call } = await service();
    await helper('POST', '/edit/news', { title: 'Cup', slug: 'cup', publishedOn: '2026-10-01', body: '# Hi' });
    expect((await call('GET', '/news')).data).toEqual([]);
    expect((await call('GET', '/news/cup')).status).toBe(404);
    expect((await helper('GET', '/edit/news')).data).toHaveLength(1);
    await helper('PUT', '/edit/news/1', { isPublished: true, importantUntil: '2027-01-14' });
    expect((await call('GET', '/news')).data).toMatchObject([{ slug: 'cup', importantUntil: '2027-01-14', hasText: 1 }]);
    await helper('PUT', '/edit/news/1', { importantUntil: '' });
    expect((await call('GET', '/news')).data).toMatchObject([{ importantUntil: null }]);
    expect((await call('GET', '/news/cup')).data.body).toBe('# Hi');
  });

  it('starts with the weights of both divisions, and checks new ones', async () => {
    const { helper } = await service();
    const { pairing, polls } = (await helper('GET', '/edit/templates')).data;
    expect(pairing).toMatchObject([{ name: 'Division 1', weights: { often: -10000 } }, { name: 'Division 2' }]);
    expect(polls).toMatchObject([{ options: ['Attending', 'Not attending', 'Attending but late'] }]);
    const body = { name: 'Mine', type: 'weighted-round-robin' };
    expect((await helper('POST', '/edit/pairingTemplates', body)).status).toBe(200);
    expect((await helper('PUT', '/edit/pairingTemplates/1', { ...body, name: 'One', weights: { never: [1] } })).status).toBe(400);
  });
});
