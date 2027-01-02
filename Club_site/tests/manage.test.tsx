// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../server/service';
import { passwordKey } from '../src/core/password';
import { TEAM_MATCHES_URL } from '../src/core/team-matches';
import { NOW, service, swissPage } from './service';

/** The screens together with the real service and its database, only without the network between them. */
const PASSWORD = 'a long enough one';
let keys: Record<'helper' | 'boss', string>;
let server: Awaited<ReturnType<typeof service>>;
let isOffline: boolean;
let question: string;

beforeAll(async () => {
  // Slow on purpose, so once for all tests.
  keys = { helper: await passwordKey('helper', PASSWORD), boss: await passwordKey('boss', PASSWORD) };
});

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  localStorage.clear();
  isOffline = false;
  question = '';
  server = await service();
  vi.stubGlobal('fetch', (url: string, options: RequestInit) =>
    isOffline ? Promise.reject(new TypeError('offline')) : handle(new Request(url, options), server.env, server.fetchPage, NOW));
  vi.stubGlobal('confirm', (asked: string) => {
    question = asked;
    return true;
  });
  const add = async (path: string, body: object) => (await server.boss('POST', `/edit/${path}`, body)).data.id as number;
  for (const [firstName, lastName] of [['Ann', 'Archer'], ['Ben', 'Baker'], ['Cat', 'Cooper'], ['Dan', 'Draper']]) await add('players', { firstName, lastName });
  await add('competitions', { name: 'Div 1', externalUrl: 'https://rating.englishchess.org.uk/events/list-games-swiss?event_code=LN1' });
  await add('matches', { competition: 1, white: 1, black: 2, result: '1-0', round: 1, playedOn: '2026-12-03' });
  await add('matches', { competition: 1, white: 3, black: 1, round: 2 });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Opens a page as someone who signed in before, or as a visitor. */
async function open(address: string, name?: 'helper' | 'boss'): Promise<UserEvent> {
  if (name) {
    const token = await server.signIn(name);
    localStorage.setItem('club.session', JSON.stringify({ token, user: { id: name === 'boss' ? 1 : 2, name, isAdmin: name === 'boss' ? 1 : 0 } }));
  }
  const { App } = await import('../src/app/App');
  render(<MemoryRouter initialEntries={[address]}><App /></MemoryRouter>);
  return userEvent.setup();
}
const heading = (name: string) => screen.findByRole('heading', { level: 1, name }, { timeout: 5000 });
const row = <T,>(text: string) => server.sql.prepare(text).all() as T[];

describe('signing in', () => {
  it('needs the right password, and sends only a key', async () => {
    server.sql.prepare("UPDATE users SET salt = 's', keyHash = ? WHERE name = 'helper'").run(await hashOf(keys.helper));
    const user = await open('/manage/');
    await user.type(screen.queryByLabelText('Name') ?? await screen.findByLabelText('Name'), 'helper');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert', {}, { timeout: 5000 })).textContent).toBe('The name or the password is wrong');
    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await heading('Manage');
    expect(localStorage.getItem('club.session')).not.toContain(PASSWORD);
    // Accounts are for administrators.
    expect(screen.queryByRole('link', { name: 'Accounts' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await heading('Sign in');
    expect(localStorage.getItem('club.session')).toBeNull();
  }, 20_000);

  it('shows visitors nothing to edit', async () => {
    await open('/competitions/1/');
    await heading('Div 1');
    expect(screen.queryByRole('navigation', { name: 'Edit this competition' })).toBeNull();
    cleanup();
    await open('/manage/players/1/');
    await heading('Sign in');
  });

  it('keeps what was typed when the sign-in ends', async () => {
    const user = await open('/manage/news/new/', 'helper');
    await user.type(await screen.findByLabelText('Title'), 'Long story');
    server.sql.exec('DELETE FROM sessions');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('link', { name: 'Sign in again in another tab' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Long story');

    // Signing in in another tab tells this one.
    const session = JSON.stringify({ token: await server.signIn('helper'), user: { id: 2, name: 'helper', isAdmin: 0 } });
    localStorage.setItem('club.session', session);
    window.dispatchEvent(new StorageEvent('storage', { key: 'club.session' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('News posts');
    expect(row('SELECT slug, isPublished FROM news')).toEqual([{ slug: 'long-story', isPublished: 0 }]);
  });
});

describe('the league', () => {
  it('adds and changes a player, and says which field is wrong', async () => {
    const user = await open('/manage/players/new/', 'helper');
    await user.type(await screen.findByLabelText('First name'), 'Eve');
    await user.type(screen.getByLabelText('Last name'), 'Evans');
    await user.type(screen.getByLabelText('ECF code'), 'nonsense');
    await user.type(screen.getByLabelText('Email'), 'eve@example.com');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('ECF code: must be six digits');
    expect(screen.getByLabelText('ECF code').getAttribute('aria-invalid')).toBe('true');
    await user.clear(screen.getByLabelText('ECF code'));
    await user.type(screen.getByLabelText('ECF code'), '123456a');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Eve E.');
    expect(row('SELECT ecfCode, email, isActive FROM players WHERE id = 5')).toEqual([{ ecfCode: '123456A', email: 'eve@example.com', isActive: 1 }]);
    // The public page does not have it.
    expect(document.body.textContent).not.toContain('eve@example.com');
  });

  it('does not delete a player with games, and deletes a competition after a question', async () => {
    const user = await open('/manage/players/1/', 'helper');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect((await screen.findByRole('alert')).textContent).toContain('still depend on this');
    cleanup();
    await open('/manage/competitions/1/');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await heading('Competitions');
    expect(question).toContain('2 matches');
    expect(row('SELECT id FROM matches')).toEqual([]);
  });

  it('adds a competition and a match', async () => {
    const user = await open('/manage/competitions/new/', 'helper');
    await user.type(await screen.findByLabelText('Name'), 'Div 1 next');
    await user.selectOptions(screen.getByLabelText('The same division last season'), 'Div 1');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Div 1 next');
    expect(row('SELECT previousSeason, startDate FROM competitions WHERE id = 2')).toEqual([{ previousSeason: 1, startDate: null }]);
    cleanup();

    await open('/manage/matches/new/?competition=2&round=3');
    await user.selectOptions(await screen.findByLabelText('White'), 'Dan D.');
    await user.selectOptions(screen.getByLabelText('Black'), 'Dan D.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Black: nobody plays against themselves');
    await user.selectOptions(screen.getByLabelText('Black'), 'Ann A.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Dan D. v Ann A.');
    expect(row('SELECT competition, round, board, result FROM matches WHERE id = 3')).toEqual([{ competition: 2, round: 3, board: null, result: 'UNPLAYED' }]);
  });

  it('fills in a round: results, dates and byes, and only sends what changed', async () => {
    await server.boss('PUT', '/edit/competitions/1/entrants', { players: [4] });
    const user = await open('/manage/competitions/1/results/', 'helper');
    await user.selectOptions(await screen.findByLabelText('Result of Cat C. v Ann A.'), '0.5-0.5');
    await user.type(screen.getByLabelText('Date for all its games'), '2026-12-10');
    // Ann and Cat play now, so only the others can have a bye.
    expect(screen.queryByLabelText('What Ann A. gets')).toBeNull();
    await user.selectOptions(screen.getByLabelText('What Ben B. gets'), 'CW');
    await user.selectOptions(screen.getByLabelText('Show'), '1');
    await user.selectOptions(screen.getByLabelText('What Dan D. gets'), 'R');
    await user.click(screen.getByRole('button', { name: 'Save everything' }));
    await heading('Div 1');
    expect(row('SELECT result, playedOn FROM matches ORDER BY id')).toEqual([{ result: '1-0', playedOn: '2026-12-03' }, { result: '0.5-0.5', playedOn: '2026-12-10' }]);
    expect(row('SELECT player, round, kind FROM specials ORDER BY player')).toEqual([{ player: 2, round: 2, kind: 'CW' }, { player: 4, round: 1, kind: 'R' }]);
    const table = screen.getAllByRole('table')[0];
    expect(table && within(table).getAllByRole('row').map(({ textContent }) => textContent)).toContain('2Ben B.11–1–CW');
  });

  it('keeps the changes when saving fails', async () => {
    const user = await open('/manage/competitions/1/results/', 'helper');
    await user.selectOptions(await screen.findByLabelText('Result of Cat C. v Ann A.'), '1-0');
    isOffline = true;
    await user.click(screen.getByRole('button', { name: 'Save everything' }));
    expect((await screen.findByRole('alert')).textContent).toContain('cannot be reached');
    isOffline = false;
    await user.click(screen.getByRole('button', { name: 'Save everything' }));
    await heading('Div 1');
    expect(row('SELECT result FROM matches WHERE id = 2')).toEqual([{ result: '1-0' }]);
  });

  it('chooses entrants', async () => {
    const user = await open('/manage/competitions/1/entrants/', 'helper');
    expect((await screen.findByLabelText<HTMLInputElement>(/Ann A./)).disabled).toBe(true);
    await user.click(screen.getByLabelText('Dan D.'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Div 1');
    expect(row('SELECT player FROM entrants')).toEqual([{ player: 4 }]);
  });

  it('ticks who said yes, and no longer changes what was saved', async () => {
    const { token } = (await server.helper('POST', '/edit/polls', { title: 'Thursday', day: '2027-01-14', competitions: [1], options: ['Yes', 'Playing in a match'] })).data as { token: string };
    for (const [name, choice, phone] of [['Ann A.', 0, '1'], ['Cat C.', 0, '2'], ['Ben B.', 1, '3']] as const) await server.call('PUT', `/vote/${token}`, { name, choice, device: phone.repeat(32) });
    const user = await open('/manage/competitions/1/pairing/', 'helper');
    expect(await screen.findByText('Who is here? (2)')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/Ben B./).checked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Suggest the round' }));
    expect(screen.getByLabelText<HTMLInputElement>('Date').value).toBe('2027-01-14');
    await user.click(screen.getByRole('button', { name: 'Save as fixtures' }));
    await heading('Div 1');
    expect(screen.queryByText('So far')).toBeNull();
  });

  it('fetches the team matches, and keeps one that was added by hand', async () => {
    server.pages.set(TEAM_MATCHES_URL, JSON.stringify([{ header: ['Home Team', 'Away Team', 'Date', 'Time', 'Event'], data: [['Peterborough A 1', 'Ely 1', 'Thu 14 Jan 27', '19:30', 'Div 1']] }]));
    const user = await open('/manage/team-matches/new/', 'helper');
    await user.type(await screen.findByLabelText('Home team'), 'Friends');
    await user.type(screen.getByLabelText('Away team'), 'Us');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-01-15' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Update from the ECF' }));
    expect(await screen.findByText('Done. Matches to come: 1.')).toBeTruthy();
    expect(screen.getByText('Peterborough A')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Friends v Us' })).toBeTruthy();
    expect(row('SELECT home, startsAt, fromEcf FROM teamMatches ORDER BY id')).toEqual([{ home: 'Friends', startsAt: null, fromEcf: 0 }, { home: 'Peterborough A', startsAt: '19:30', fromEcf: 1 }]);
  });

  it('suggests a round', async () => {
    const user = await open('/manage/competitions/1/pairing/', 'helper');
    for (const name of [/Ann A./, /Ben B./, /Cat C./]) await user.click(await screen.findByLabelText(name));
    await user.click(screen.getByRole('button', { name: 'Suggest the round' }));
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.getByText(/has no opponent/)).toBeTruthy();
    // The game of round 2 was never played, so this takes its place.
    expect(screen.getByLabelText<HTMLInputElement>('Round').value).toBe('2');
    expect(screen.getByText(/Saving replaces them/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save as fixtures' }));
    await heading('Div 1');
    expect(screen.getByRole('heading', { name: 'Fixtures' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /^Photograph the score sheet of / })).toHaveLength(1);
    expect(row('SELECT round, board, result FROM matches WHERE round = 2')).toEqual([{ round: 2, board: 1, result: 'UNPLAYED' }]);
  });

  it('fetches from the ECF at once', async () => {
    server.pages.set('https://rating.englishchess.org.uk/events/list-games-swiss?event_code=LN1', swissPage(['Eve', 'Evans', '123456A', '1 2+'], ['Fay', 'Ford', '123457B', '2 1–']));
    const user = await open('/competitions/1/', 'helper');
    await user.click(await screen.findByRole('button', { name: 'Update from the ECF' }));
    expect(await screen.findByText('Done. new games: 1, new players: 2.')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Eve E.' }).length).toBeGreaterThan(0);
  });

  it('asks before something typed is lost', async () => {
    const user = await open('/manage/players/1/', 'helper');
    await user.type(await screen.findByLabelText('Phone'), '1');
    vi.stubGlobal('confirm', () => false);
    await user.click(screen.getByRole('link', { name: 'Polls' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Ann Archer');
    vi.stubGlobal('confirm', () => true);
    await user.click(screen.getByRole('link', { name: 'Polls' }));
    await heading('Polls');
  });
});

describe('news, polls and rules', () => {
  it('publishes a post with a preview, and makes its address from the title', async () => {
    const user = await open('/manage/news/new/', 'helper');
    await user.type(await screen.findByLabelText('Title'), 'Café & Queen’s Cup!');
    await user.type(screen.getByLabelText('Text'), '**Hello**');
    expect(document.querySelector('.preview strong')?.textContent).toBe('Hello');
    await user.click(screen.getByLabelText('Show it to everyone'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Café & Queen’s Cup!');
    expect(row('SELECT slug, publishedOn FROM news')).toEqual([{ slug: 'cafe-queens-cup', publishedOn: '2027-01-01' }]);
  });

  it('makes a poll, closes it and removes a vote', async () => {
    const user = await open('/manage/polls/new/', 'helper');
    await screen.findByLabelText('Question');
    await user.click(screen.getByRole('button', { name: 'Make the poll' }));
    await heading('Who is coming on Thursday 7 January?');
    const link = screen.getByLabelText<HTMLInputElement>('Link').value;
    const token = link.split('#')[1] ?? '';
    expect(link).toMatch(/\/vote\/#[\da-f]{32}$/);
    await server.call('PUT', `/vote/${token}`, { name: 'Zoe', choice: 1, device: 'b'.repeat(32) });
    await user.click(screen.getByRole('button', { name: 'Close the poll' }));
    await user.click(await screen.findByRole('button', { name: 'Remove the vote of Zoe' }));
    await waitFor(() => { expect(row('SELECT id FROM votes')).toEqual([]); });
    expect(row('SELECT isOpen, day, competitions, options FROM polls')).toEqual([
      { isOpen: 0, day: '2027-01-07', competitions: '[1]', options: '["Yes, 6–7pm","Yes, 7–8pm","Not available","Playing in a match","I’m not sure yet"]' },
    ]);
  });

  it('keeps sets of answers and pairing rules', async () => {
    const user = await open('/manage/poll-templates/new/', 'helper');
    await user.type(await screen.findByLabelText('Name'), 'Match');
    await user.type(screen.getByLabelText('Answers'), 'Home{enter}{enter}Away ');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('link', { name: 'Match' })).toBeTruthy();
    expect(row('SELECT options FROM pollTemplates WHERE name = \'Match\'')).toEqual([{ options: '["Home","Away"]' }]);
    cleanup();

    await open('/manage/pairing/new/?type=weighted-swiss');
    await user.type(await screen.findByLabelText('Name'), 'Ours');
    await user.clear(screen.getByLabelText('Met twice or more'));
    await user.type(screen.getByLabelText('Met twice or more'), '-5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('link', { name: 'Ours' })).toBeTruthy();
    expect(row<{ weights: string }>('SELECT weights FROM pairingTemplates WHERE name = \'Ours\'').map(({ weights }) => JSON.parse(weights) as unknown)).toEqual([
      { never: [1100, 1000, 800, 500, 300, 0, -9000, -10000], once: [400, 300, 100, 0, -2000, -7000, -10000], often: -5 },
    ]);
  });
});

describe('accounts', () => {
  it('lets an administrator add one, with a good password', async () => {
    const user = await open('/manage/accounts/new/', 'boss');
    await user.type(await screen.findByLabelText('Name'), 'gina');
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.type(screen.getByLabelText('The same once more'), 'short');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('at least 10');
    await user.type(screen.getByLabelText('New password'), ' and longer');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('is not the same'); });
    await user.type(screen.getByLabelText('The same once more'), ' and longer');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Accounts');
    const signedIn = await server.call('POST', '/sign-in', { name: 'gina', key: await passwordKey('gina', 'short and longer') });
    expect(signedIn.data.user).toMatchObject({ name: 'gina', isAdmin: 0 });
  }, 20_000);

  it('changes the own password and stays signed in', async () => {
    server.sql.prepare("UPDATE users SET salt = 's', keyHash = ? WHERE name = 'helper'").run(await hashOf(keys.helper));
    server.signIn = async () => (await server.call('POST', '/sign-in', { name: 'helper', key: keys.helper })).data.token as string;
    const user = await open('/manage/password/', 'helper');
    await user.type(await screen.findByLabelText('Old password'), PASSWORD);
    await user.type(screen.getByLabelText('New password'), `${PASSWORD}!`);
    await user.type(screen.getByLabelText('The same once more'), `${PASSWORD}!`);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Manage');
    expect((await server.call('POST', '/sign-in', { name: 'helper', key: keys.helper })).status).toBe(401);
  }, 20_000);
});

async function hashOf(key: string) {
  const { hash } = await import('../server/sign-in');
  return hash(`s${key}`);
}
