import { describe, expect, it } from 'vitest';
import { readExport, restorable, toSql } from '../scripts/django-export';
import { service } from './service';

const T = '2026-10-13T21:52:00.123456+01:00';
const weights = {
  w_never_met: 1, w_met_last_once: 2, w_met_last_twice: 3, w_gap_adjacent: 4, w_gap_one: 5, w_gap_two: 6, w_gap_three: 7, w_gap_far: 8, w_repeat: 9,
  s_new_gap0: 11, s_new_gap1: 12, s_new_gap2: 13, s_new_gap3: 14, s_new_gap4: 15, s_new_gap5: 16, s_new_gap6: 17, s_new_far: 18,
  s_re_gap0: 21, s_re_gap1: 22, s_re_gap2: 23, s_re_gap3: 24, s_re_gap4: 25, s_re_gap5: 26, s_re_far: 27, s_repeat: 28,
};
const AWKWARD = `It's "odd"; DROP TABLE players; -- \n\n<iframe src='x'></iframe> ½ 👍\r\n`;
const LONG = `${AWKWARD}${"'½👍".repeat(24_000)}end`;

type Fields = Record<string, unknown>;
const player = (pk: number, firstName: string, more: Fields = {}) => ({
  model: 'club.player', pk,
  fields: {
    first_name: firstName, last_name: 'O’Neil', ecf_code: null, email: '', phone: '', joined_on: null, is_active: true, notes: '', ratings_refreshed_at: null,
    ecf_member_class: '', ecf_member_expires: null, ecf_record_status: '', created_at: T, updated_at: T, ...more,
  },
});
const competition = (pk: number, more: Fields = {}) => ({
  model: 'club.competition', pk,
  fields: {
    name: `Div ${String(pk)}`, kind: 'LEAGUE', time_control: 'CLASSICAL', season: '2026/27', start_date: '2026-09-10', end_date: null, location: '', external_url: '',
    description: '', previous_season: null, is_active: true, created_at: T, updated_at: T, entrants: [], ...more,
  },
});
const match = (pk: number, white: number, black: number, more: Fields = {}) => ({
  model: 'club.match', pk,
  fields: { competition: 3, white, black, result: '1-0', from_ecf: false, played_on: '2026-09-10', round_number: 1, board_number: null, external_url: '', notes: '', created_at: T, updated_at: T, ...more },
});
const row = (model: string, pk: number, fields: Fields) => ({ model: `club.${model}`, pk, fields });

/** One of everything, with gaps in the numbers and rows out of order, as after years of use. */
const EVERYTHING = [
  match(70, 9, 4, { from_ecf: true, notes: AWKWARD }),
  player(9, 'Ann', { ecf_code: '123456A', email: 'ann@example.com', phone: '01733', notes: AWKWARD, ecf_member_class: 'Gold', ecf_member_expires: '2027-08-31', ratings_refreshed_at: T }),
  player(4, 'Ben', { ecf_code: '', is_active: false }),
  player(6, 'Cat'),
  competition(3, { previous_season: 8, entrants: [6, 9] }),
  competition(8, { season: '2025/26' }),
  row('specialresult', 1, { competition: 3, player: 6, round_number: 1, kind: 'CW', created_at: T, updated_at: T }),
  row('rating', 1, { player: 9, kind: 'STANDARD', period: '2026-10-01', rating: 1650, category: 'A', fetched_at: T }),
  row('newspost', 5, { title: 'Long', slug: 'Silver_Queen-2025', published_on: '2026-10-01', summary: '', body: LONG, is_published: true, created_at: T, updated_at: T }),
  row('newspost', 6, { title: 'Draft', slug: 'draft', published_on: '2026-10-02', summary: '', body: '', is_published: false, created_at: T, updated_at: T }),
  row('pairingconfig', 1, { name: 'Division 1', pairing_type: 'weighted-round-robin', ...weights, created_at: T, updated_at: T }),
  row('pairingconfig', 2, { name: 'Ours', pairing_type: 'weighted-swiss', ...weights, created_at: T, updated_at: T }),
  row('pollconfig', 2, { name: 'Coming?', created_at: T, updated_at: T }),
  row('pollconfigoption', 1, { config: 2, label: 'No', order: 2 }),
  row('pollconfigoption', 2, { config: 2, label: 'Yes', order: 1 }),
  row('poll', 7, { config: 2, title: 'Thursday?', token: 'aB-_aaaaaaaaaaaaaaaaaa', is_open: true, created_at: T, updated_at: T }),
  row('polloption', 31, { poll: 7, label: 'No', order: 2 }),
  row('polloption', 32, { poll: 7, label: 'Yes', order: 1 }),
  row('pollvote', 1, { poll: 7, voter_name: 'Zoe', option: 31, device_key: 'secret', created_at: T, updated_at: T }),
  row('pollvote', 2, { poll: 7, voter_name: 'Yan', option: 32, device_key: '', created_at: T, updated_at: T }),
  row('ratingrefreshrun', 1, { scope: 'ALL' }),
];
const read = (rows: unknown) => readExport(JSON.stringify(rows));

async function loaded(rows: unknown) {
  const all = await service();
  const { tables, problems } = read(rows);
  expect(problems).toEqual([]);
  const load = () => { all.sql.exec(`BEGIN; ${toSql(tables)} COMMIT;`); };
  load();
  return { ...all, tables, load };
}

describe('the import from the Django site', () => {
  it('brings everything, with the same numbers', async () => {
    const { call, helper } = await loaded(EVERYTHING);
    const { data: league } = await call('GET', '/league');
    expect(league.matches).toMatchObject([{ id: 70, white: 9, black: 4, result: '1-0', fromEcf: 1, round: 1 }]);
    expect(league.competitions).toMatchObject([{ id: 8, previousSeason: null }, { id: 3, previousSeason: 8, startDate: '2026-09-10', endDate: null }]);
    expect(league.entrants).toEqual([{ competition: 3, player: 6 }, { competition: 3, player: 9 }]);
    expect(league.specials).toEqual([{ competition: 3, player: 6, round: 1, kind: 'CW' }]);
    expect(JSON.stringify(league)).not.toContain('ann@example.com');
    const players = (await helper('GET', '/edit/players')).data as { id: number }[];
    expect(players.find(({ id }) => id === 9)).toMatchObject({
      ecfCode: '123456A', email: 'ann@example.com', phone: '01733', notes: AWKWARD.trim(), memberClass: 'Gold', memberExpires: '2027-08-31', isActive: 1, ecfFetchedAt: '2026-10-13T20:52:00.123Z',
    });
    expect(players.find(({ id }) => id === 4)).toMatchObject({ ecfCode: null, isActive: 0 });
    expect(JSON.stringify((await call('GET', '/ratings')).data)).toContain('1650');
  });

  it('keeps long and awkward texts whole', async () => {
    const { call, tables } = await loaded(EVERYTHING);
    expect((await call('GET', '/news/silver-queen-2025')).data.body).toBe(LONG.trim());
    expect((await call('GET', '/news')).data).toHaveLength(1);
    // Cloudflare refuses longer ones.
    for (const statement of toSql(tables).split(/;\n(?=INSERT|UPDATE|DELETE)/)) expect(Buffer.byteLength(statement)).toBeLessThan(100_000);
  });

  it('brings polls with each vote at the right answer, and templates', async () => {
    const { call, helper } = await loaded(EVERYTHING);
    const { data: poll } = await call('GET', '/vote/aB-_aaaaaaaaaaaaaaaaaa');
    expect(poll.options).toEqual(['Yes', 'No']);
    expect(poll.votes.map((vote: { name: string; choice: number }) => [vote.name, vote.choice])).toEqual([['Yan', 0], ['Zoe', 1]]);
    expect((await helper('GET', '/edit/templates')).data).toEqual({
      pairing: [
        { id: 1, name: 'Division 1', type: 'weighted-round-robin', weights: { never: [1, 2, 3], once: [4, 5, 6, 7, 8], often: 9 } },
        { id: 2, name: 'Ours', type: 'weighted-swiss', weights: { never: [11, 12, 13, 14, 15, 16, 17, 18], once: [21, 22, 23, 24, 25, 26, 27], often: 28 } },
      ],
      polls: [{ id: 2, name: 'Coming?', options: ['Yes', 'No'] }],
    });
  });

  it('replaces what was there, keeps the accounts, and never shows an old answer', async () => {
    const { call, helper, load } = await loaded(EVERYTHING);
    await call('GET', '/league');
    await helper('POST', '/edit/players', { firstName: 'Dan', lastName: 'Extra' });
    await helper('PUT', '/edit/matches/70', { notes: 'changed' });
    load();
    const { data: league } = await call('GET', '/league');
    expect(league.players).toHaveLength(3);
    expect((await helper('GET', '/me')).data.name).toBe('helper');
    // New rows go on after the highest number.
    expect((await helper('POST', '/edit/players', { firstName: 'Dan', lastName: 'Extra' })).data.id).toBe(10);
  });

  it('says what it leaves out or changes, loudest about what it does not know', () => {
    const { remarks } = read([...EVERYTHING, player(20, 'Eve', { shoe_size: 7 }), row('trophy', 1, {})]);
    expect(remarks).toEqual([
      'Not taken over: the field shoe_size of club.player, WHICH THIS IMPORT DOES NOT KNOW',
      'Not taken over: 1 rows of club.ratingrefreshrun, a log that is not needed',
      'Not taken over: 1 rows of club.trophy, WHICH THIS IMPORT DOES NOT KNOW',
      'The address of a news post changes from Silver_Queen-2025 to silver-queen-2025',
    ]);
  });

  it('names every row that cannot be loaded, without what is in it', () => {
    const { problems } = read([player(1, 'Ann', { ecf_code: 'oops', email: 'ann@example.com' }), player(2, ''), competition(3, { external_url: 'javascript:alert(1)' }), match(5, 1, 2, { played_on: '2026-02-31' })]);
    expect(problems).toEqual([
      'player 1: ecfCode: must be six digits and a letter, such as 356372J',
      'player 2: firstName: must not be empty',
      'competition 3: externalUrl: must start with https://',
      'match 5: playedOn: must be a date',
      'There are no players or no competitions in this file',
    ]);
  });

  it('notices rows that do not fit together', () => {
    const vote = (pk: number, name: string, option: number) => row('pollvote', pk, { poll: 7, voter_name: name, option, device_key: '' });
    const fit = EVERYTHING.filter(({ model }) => model !== 'club.pollvote');
    expect(read([...fit, match(71, 9, 99), match(72, 6, 6), player(10, 'Dup', { ecf_code: '123456a' }), vote(1, 'Zoe', 31), vote(2, 'ZOE', 32)]).problems).toEqual([
      'matches 71: its black 99 is not in the file',
      'players 10: another row has the same ecfCode',
      'votes 2: another row has the same poll and name',
      'matches 72: White and Black are the same player',
    ]);
    expect(read([...fit, vote(1, 'Zoe', 999)]).problems).toEqual(['pollvote 1: its answer does not belong to its poll']);
  });

  it('makes a copy that can be put back, without the ready answers', () => {
    const copy = 'PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE IF NOT EXISTS "a"(\n  id INTEGER);\nCREATE TABLE answers (area TEXT);\nINSERT INTO "answers" ("area") VALUES(\'x;\');\nINSERT INTO "a" ("id") VALUES(1);\n';
    expect(restorable(copy)).toBe(
      'DROP TABLE IF EXISTS answers;\nDROP TABLE IF EXISTS a;\nPRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE IF NOT EXISTS "a"(\n  id INTEGER);\nCREATE TABLE answers (area TEXT);\nINSERT INTO "a" ("id") VALUES(1);\n',
    );
  });

  it('refuses files that are something else', () => {
    expect(() => readExport('[{"model": "club.pl')).toThrow('not complete JSON');
    expect(() => readExport('{"players": []}')).toThrow('not a file from');
    expect(read([]).problems).toHaveLength(1);
  });
});
