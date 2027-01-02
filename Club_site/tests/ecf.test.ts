import { describe, expect, it } from 'vitest';
import { updateSome } from '../server/ecf-update';
import { readEvent, readProfile, readSwiss } from '../src/core/ecf';
import { eventPage, NOW, service, swissPage } from './service';

const SWISS = 'https://rating.englishchess.org.uk/events/list-games-swiss?event_code=LN1';
const EVENT = SWISS.replace('swiss', 'event');
const PROFILE = `<table><tr><td>Class:</td><td>3 &#127313; Bronze</td><td>28 Feb 2027</td></tr>
  <tr><td>Status:</td><td>Active</td><td>Active/Inactive/Deceased/Merged</td></tr></table>
  <table><tr><td>Standard</td><td>Rapid</td><td>Blitz</td><td></td></tr>
  <tr><td>1638A</td><td>1514K</td><td></td><td>Jul 2026</td></tr><tr><td>121</td><td></td><td></td><td>Jan 2019</td></tr></table>`;
const PAGE = swissPage(['Ann', 'Lee', '100001A', '1 2+', '2 3='], ['Bob', 'Ray', '100002B', '2 1–', ''], ['Cat', 'Poe', '100003C', '', '1 1=']);

async function withCompetition(body: object = { startDate: '2026-09-24' }) {
  const all = await service();
  await all.helper('POST', '/edit/competitions', { name: 'Div 1', externalUrl: SWISS, ...body });
  all.pages.set(SWISS, PAGE);
  const update = () => all.helper('POST', '/edit/competitions/1/update');
  const league = async () => (await all.call('GET', '/league')).data;
  return { ...all, update, league };
}

describe('reading ECF pages', () => {
  it('reads each game once, from the side of White, and works out the dates', () => {
    const { players, games } = readSwiss(PAGE, '2026-09-24', new Map());
    expect(players.map(({ key }) => key)).toEqual(['100001A', '100002B', '100003C']);
    // The week after is the first Thursday of October, when the club does not play.
    expect(games).toEqual([
      { round: 1, white: '100001A', black: '100002B', result: '1-0', playedOn: '2026-09-24' },
      { round: 2, white: '100003C', black: '100001A', result: '0.5-0.5', playedOn: '2026-10-08' },
    ]);
  });

  it('goes on from dates that are known, and makes none up', () => {
    expect(readSwiss(PAGE, null, new Map([[1, '2026-11-12']])).games.map(({ playedOn }) => playedOn)).toEqual(['2026-11-12', '2026-11-19']);
    expect(readSwiss(PAGE, null, new Map()).games.map(({ playedOn }) => playedOn)).toEqual([null, null]);
  });

  it('reads games with dates and names', () => {
    const { players, games } = readEvent(eventPage(['8 Oct 2026', 'Ann van Lee', '&#189;-&frac12;', 'Bob Ray'], ['24 Sep 2026', 'Bob Ray', '0-1', 'Ann van Lee']));
    expect(players[0]).toMatchObject({ firstName: 'Ann van', lastName: 'Lee', ecfCode: null });
    expect(games.map(({ round, result, playedOn }) => [round, result, playedOn])).toEqual([[2, '0.5-0.5', '2026-10-08'], [1, '0-1', '2026-09-24']]);
  });

  it('reads ratings, turns old grades into ratings, and reads the membership', () => {
    const { ratings, ...member } = readProfile(PROFILE);
    expect(member).toEqual({ memberClass: 'Bronze', memberExpires: '2027-02-28', recordStatus: 'Active' });
    expect(ratings).toEqual([
      { kind: 'STANDARD', month: '2026-07-01', rating: 1638, category: 'A' },
      { kind: 'RAPID', month: '2026-07-01', rating: 1514, category: 'K' },
      { kind: 'STANDARD', month: '2019-01-01', rating: 1608, category: '' },
    ]);
    expect(() => readProfile('<html>')).toThrow('no ratings');
  });
});

describe('updating from the ECF', () => {
  it('adds players and games once', async () => {
    const { update, league } = await withCompetition();
    expect((await update()).data).toEqual({ playersAdded: 3, gamesAdded: 2, resultsChanged: 0, byesCleared: 0 });
    expect((await update()).data).toEqual({ playersAdded: 0, gamesAdded: 0, resultsChanged: 0, byesCleared: 0 });
    const { matches, players } = await league();
    expect(players).toHaveLength(3);
    expect(matches).toMatchObject([{ round: 2, white: 3, black: 1, fromEcf: 1 }, { round: 1, white: 1, black: 2 }]);
  });

  it('corrects results, also when the colours are stored the other way round, and keeps dates set by hand', async () => {
    const { update, league, sql } = await withCompetition();
    await update();
    sql.exec("UPDATE matches SET white = 2, black = 1, result = '1-0', playedOn = '2026-09-25' WHERE round = 1");
    expect((await update()).data.resultsChanged).toBe(1);
    expect((await league()).matches[1]).toMatchObject({ white: 2, black: 1, result: '0-1', playedOn: '2026-09-25' });
  });

  it('keeps both games of two players who met twice on one evening', async () => {
    const { update, league, pages } = await withCompetition({ externalUrl: EVENT });
    pages.set(EVENT, eventPage(['8 Oct 2026', 'Ann Lee', '1-0', 'Bob Ray'], ['8 Oct 2026', 'Bob Ray', '1-0', 'Ann Lee']));
    expect((await update()).data.gamesAdded).toBe(2);
    expect((await update()).data).toMatchObject({ gamesAdded: 0, resultsChanged: 0 });
    expect((await league()).matches).toMatchObject([{ white: 1, black: 2, result: '1-0' }, { white: 2, black: 1, result: '1-0' }]);
  });

  it('clears a bye in a round that was played', async () => {
    const { update, league, sql } = await withCompetition();
    sql.exec("INSERT INTO players (id, firstName, lastName, ecfCode) VALUES (1, 'Ann', 'Lee', '100001A')");
    sql.exec("INSERT INTO specials VALUES (1, 1, 1, 'B'), (1, 1, 5, 'B')");
    expect((await update()).data).toMatchObject({ byesCleared: 1, playersAdded: 2 });
    expect((await league()).specials).toEqual([{ competition: 1, player: 1, round: 5, kind: 'B' }]);
  });

  it('notes what went wrong and changes nothing', async () => {
    const { update, pages, sql, league } = await withCompetition();
    for (const [page, message] of [[503, 'answered 503'], ['<html>', 'no games']] as const) {
      pages.set(SWISS, page);
      const answer = await update();
      expect(answer.status).toBe(502);
      expect(answer.data.message).toContain(message);
      expect(sql.prepare('SELECT ecfProblem FROM competitions').get()).toEqual({ ecfProblem: answer.data.message });
    }
    expect((await league()).matches).toEqual([]);
  });

  it('fetches nothing but the ECF website', async () => {
    const { update, helper, asked } = await withCompetition();
    await helper('PUT', '/edit/competitions/1', { externalUrl: 'https://evil.test/list-games-swiss' });
    expect((await update()).status).toBe(502);
    expect(asked).toEqual([]);
  });

  it('stores the ratings of a player', async () => {
    const { helper, pages, call, league } = await withCompetition();
    await helper('POST', '/edit/players', { firstName: 'Ann', lastName: 'Lee', ecfCode: '100001A' });
    pages.set('https://rating.englishchess.org.uk/players?ECF_code=100001A', PROFILE);
    expect((await call('GET', '/ratings')).data).toEqual({});
    expect((await helper('POST', '/edit/players/1/update')).data).toEqual({ ratings: 3 });
    expect((await call('GET', '/ratings')).data).toEqual({
      1: { STANDARD: [['2019-01-01', 1608, ''], ['2026-07-01', 1638, 'A']], RAPID: [['2026-07-01', 1514, 'K']] },
    });
    expect((await league()).players[0]).toMatchObject({ memberClass: 'Bronze', memberExpires: '2027-02-28' });
  });
});

describe('the timed update', () => {
  it('takes turns, and a page that fails does not hold up the others', async () => {
    const { env, fetchPage, asked, pages } = await withCompetition();
    // The team matches have a turn of their own, tested with the club nights.
    await env.DB.prepare('DELETE FROM teamUpdates').run();
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
    pages.set('https://rating.englishchess.org.uk/players?ECF_code=100002B', PROFILE);
    await updateSome(env, fetchPage, at(0));
    expect(asked).toEqual([SWISS]);
    await updateSome(env, fetchPage, at(15));
    await updateSome(env, fetchPage, at(30));
    await updateSome(env, fetchPage, at(45));
    const codes = asked.slice(1).map((url) => url.split('=')[1]);
    expect(codes.sort()).toEqual(['100001A', '100002B', '100003C']);
    // The next day the games again, the next week the players.
    await updateSome(env, fetchPage, at(25 * 60));
    expect(asked.slice(4)).toEqual([SWISS]);
    await updateSome(env, fetchPage, at(8 * 24 * 60));
    expect(asked).toHaveLength(8);
  });
});
