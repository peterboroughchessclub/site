// @vitest-environment jsdom
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fireEvent, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, today } from '../src/core/days';
import type { Competition, League, Match, NewsItem, NewsPost, Player, PollView, Ratings } from '../src/core/types';

const player = (id: number, firstName: string, lastName: string, more: Partial<Player> = {}): Player => ({
  id, firstName, lastName, ecfCode: null, isActive: 1, memberClass: '', memberExpires: null, recordStatus: '', ...more,
});
const competition = (id: number, name: string, more: Partial<Competition> = {}): Competition => ({
  id, name, kind: 'LEAGUE', timeControl: 'CLASSICAL', season: '', startDate: null, endDate: null, location: '',
  externalUrl: '', description: '', previousSeason: null, isActive: 1, ...more,
});
const match = (id: number, white: number, black: number, result: Match['result'], more: Partial<Match> = {}): Match => ({
  id, competition: 1, white, black, result, fromEcf: 0, playedOn: '2026-12-03', round: 1, board: null, externalUrl: '', notes: '', ...more,
});

const LEAGUE: League = {
  players: [
    player(1, 'Ann', 'Archer', { ecfCode: '100001A', memberClass: 'Bronze', memberExpires: '2026-08-31' }),
    player(2, 'Ben', 'Baker'), player(3, 'Cat', 'Cooper'), player(4, 'Dan', 'Draper'),
  ],
  competitions: [competition(1, 'Peterborough Chess Club 26/27 Div 1 Winter', { season: '2026/27' }), competition(2, 'Old Cup', { kind: 'TOURNAMENT', isActive: 0 })],
  matches: [
    match(1, 1, 2, '1-0'), match(2, 3, 1, '0.5-0.5', { round: 2, playedOn: '2026-12-10' }),
    match(3, 2, 3, 'UNPLAYED', { round: 3, playedOn: null }), match(4, 4, 1, '1-0', { competition: 2, playedOn: '2024-01-04' }),
  ],
  specials: [{ competition: 1, player: 2, round: 2, kind: 'CW' }],
  entrants: [],
  teamMatches: [{ id: 1, competition: 'Cambs Division 1', home: 'Peterborough A', away: 'St Ives A', playedOn: '2027-01-14', startsAt: '19:30', venue: '', fromEcf: 1 }],
  nights: [{ poll: 1, day: '2027-01-14', competitions: [1], coming: [1, 2, 3] }],
};
const RATINGS: Ratings = { 1: { STANDARD: [['2026-09-01', 1500, 'K'], ['2026-12-01', 1520, 'K']] }, 2: { STANDARD: [['2026-12-01', 1700, 'K']] } };
const POST: NewsPost = {
  id: 1, title: 'A simul', slug: 'simul', publishedOn: '2026-12-10', summary: 'Twenty boards', isPublished: 1, importantUntil: null,
  body: '**Well** played<script>window.bad = 1</script><img src="x" onerror="window.bad = 1">\n\n[x](javascript:alert(1))\n\n<iframe src="https://lichess.org/embed/game/a"></iframe>\n\n<iframe src="https://example.com/"></iframe>',
};
let poll: PollView;
let news: NewsItem[];
let isOffline: boolean;
const sent: { path: string; method: string; body: unknown; headers: Record<string, string> }[] = [];

beforeEach(() => {
  // The pages remember the league while the visitor moves around; every test starts as a new visit.
  vi.resetModules();
  vi.useFakeTimers({ now: new Date('2027-01-01T12:00Z'), toFake: ['Date'] });
  localStorage.clear();
  sent.length = 0;
  isOffline = false;
  news = [{ ...POST, hasText: 1 }];
  poll = { title: 'Thursday?', day: '2027-01-14', isOpen: 1, options: ['Yes', 'No'], votes: [{ id: 5, name: 'Zoe', choice: 1 }], mine: [] };
  vi.stubGlobal('fetch', (url: string, { method, body, headers = {} }: { method: string; body?: string; headers?: Record<string, string> }) => {
    if (isOffline) return Promise.reject(new TypeError('offline'));
    const path = new URL(url).pathname;
    sent.push({ path, method, body: body === undefined ? undefined : JSON.parse(body), headers });
    if (path === '/vote/key' && method === 'PUT') {
      const { name, choice, vote } = JSON.parse(body ?? '') as { name: string; choice: number; vote?: number | null };
      const id = vote === undefined ? (poll.mine[0] ?? 6) : (vote ?? 7);
      poll = { ...poll, votes: [...poll.votes.filter((one) => one.id !== id), { id, name, choice }], mine: [...new Set([...poll.mine, id])] };
    }
    const answers: Record<string, unknown> = { '/league': LEAGUE, '/ratings': RATINGS, '/news': news, '/news/simul': POST, '/vote/key': poll };
    return Promise.resolve(path in answers ? Response.json(answers[path]) : Response.json({ message: 'That does not exist (any more).' }, { status: 404 }));
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(address: string) {
  const { App } = await import('../src/app/App');
  render(<MemoryRouter initialEntries={[address]}><App /></MemoryRouter>);
  return userEvent.setup();
}
const rows = () => screen.getAllByRole('row').slice(1).map((row) => row.textContent);
const main = () => screen.getByRole('main');

describe('the club pages', () => {
  it('show the venue before any data is there, and the news after', async () => {
    await open('/');
    expect(main().textContent).toContain('77 Broadway');
    expect(await screen.findByRole('link', { name: 'A simul' })).toBeTruthy();
    expect(document.title).toBe('Peterborough Chess Club');
  });

  it('show important news until its last day, and no longer', async () => {
    const day = today();
    news = [
      { ...POST, id: 2, title: 'Christmas break', summary: 'Back on 14 January', importantUntil: day, hasText: 0 },
      { ...POST, id: 3, title: 'Old notice', importantUntil: addDays(day, -1), hasText: 1 },
      { ...POST, id: 4, title: 'New venue', slug: 'venue', importantUntil: addDays(day, 1), hasText: 1 },
    ];
    await open('/');
    const notices = await screen.findAllByRole('region', { name: 'Important' });
    expect(notices.map((one) => one.textContent)).toEqual(['ImportantChristmas breakBack on 14 January', 'ImportantNew venueTwenty boardsRead more about New venue']);
    expect(screen.getByRole('link', { name: 'Read more about New venue' }).getAttribute('href')).toBe('/news/venue/');
  });

  it('only point to pictures, papers and pages that exist', async () => {
    const { PAGES } = await import('../src/app/App');
    const texts = readdirSync('src/club').filter((name) => name.endsWith('.html')).map((name) => readFileSync(`src/club/${name}`, 'utf8')).join('');
    const addresses = [...texts.matchAll(/(?:href|src)="(\/[^"]*)"/g)].map(([, address = '']) => address);
    expect(addresses.length).toBeGreaterThan(20);
    expect(addresses.filter((address) => !(address in PAGES) && !existsSync(`public${address}`))).toEqual([]);
  });

  it('are finished files with their own title, without the data', async () => {
    const { prerender } = await import('../src/app/prerender');
    const pages = prerender();
    expect(pages.find(({ path }) => path === '/club/history/')).toMatchObject({ title: '<title>History · Peterborough Chess Club</title>', html: expect.stringContaining('Bedford Coffee House') as unknown });
    expect(pages.find(({ path }) => path === '/players/')?.html).toContain('Loading');
    expect(pages.every(({ title }) => title)).toBe(true);
    expect(pages.filter(({ html }) => html && html.split('<h1').length !== 2)).toEqual([]);
  });

  it('say so when an address leads nowhere', async () => {
    await open('/nowhere/');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });
});

describe('the league pages', () => {
  it('show who leads and how ratings moved', async () => {
    await open('/overview/');
    const leaders = (await screen.findByRole('heading', { name: 'Leaderboards' })).closest('section') ?? main();
    expect(within(leaders).getByRole('link', { name: '26/27 Div 1 Winter' })).toBeTruthy();
    expect(within(leaders).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '1Ann Archer1 won, 1 drawn, 0 lost1½', '2Ben Baker0 won, 0 drawn, 1 lost, 1 without a game1', '3Cat Cooper0 won, 1 drawn, 0 lost½',
    ]);
    expect(rows()).toEqual(['Ben Baker1700new', 'Ann Archer1520▲ +20']);
  });

  it('show on the overview only the matches of the next two weeks', async () => {
    const before = LEAGUE.teamMatches;
    LEAGUE.teamMatches = ['2027-01-15', '2027-01-16'].map((playedOn, id) => ({ id, competition: '', home: 'Peterborough A', away: `Team ${String(id)}`, playedOn, startsAt: null, venue: '', fromEcf: 1 }));
    await open('/overview/');
    expect(await screen.findByText('Team 0')).toBeTruthy();
    expect(screen.queryByText('Team 1')).toBeNull();
    expect(screen.getByRole('link', { name: 'All on the ECF website' })).toBeTruthy();
    cleanup();
    await open('/');
    expect(await screen.findByText('Team 1')).toBeTruthy();
    LEAGUE.teamMatches = before;
  });

  it('put the dates of the rating changes the right way round', async () => {
    await open('/overview/?from=2026-12-31&to=2026-09-15');
    expect((await screen.findByLabelText<HTMLInputElement>('From')).value).toBe('2026-09-15');
  });

  it('show the table and the games of a competition', async () => {
    await open('/competitions/1/');
    const [table, games] = await screen.findAllByRole('table');
    if (!table || !games) throw new Error('A table is missing');
    expect(within(table).getAllByRole('row').map((row) => row.textContent)).toEqual([
      '#PlayerPointsGamesPerf.R1R2', '1Ann Archer 15201½2–2+3=', '2Ben Baker 170011–1–CW', '3Cat Cooper½1–·1=',
    ]);
    expect(within(games).getAllByRole('row').slice(1).map((row) => row.textContent)).toEqual([
      '10 Dec 20262Cat Cooper½–½Ann Archer 1520', '3 Dec 20261Ann Archer 15201–0Ben Baker 1700',
    ]);
    // What is still to be played stands apart, with a way to scan it.
    expect(screen.getByText('Round 3, no date yet')).toBeTruthy();
    const scan = screen.getByRole('link', { name: 'Photograph the score sheet of Ben Baker v Cat Cooper' });
    expect(scan.getAttribute('href')).toMatch(/^\/Chess_score_sheet_eater\/scan\/#white=Ben\+Baker&black=Cat\+Cooper&.*&photo=camera$/);
  });

  it('filter and sort the players, with the choice in the address', async () => {
    const user = await open('/players/');
    await screen.findByRole('table');
    expect(rows().map((row) => row?.slice(0, 4))).toEqual(['Ann ', 'Ben ', 'Cat ']);
    await user.click(screen.getByRole('link', { name: 'Rating' }));
    await user.click(screen.getByRole('link', { name: 'Rating' }));
    // Nobody knows the rating of Cat, so she stays at the end.
    expect(rows().map((row) => row?.slice(0, 4))).toEqual(['Ben ', 'Ann ', 'Cat ']);
    await user.type(screen.getByLabelText('Name or ECF code'), '100001');
    expect(rows()).toHaveLength(1);
    await user.clear(screen.getByLabelText('Name or ECF code'));
    await user.selectOptions(screen.getByLabelText('Status'), 'all');
    expect(rows()).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Show them' }));
    expect(rows()).toEqual([expect.stringContaining('Bronze expired Aug 2026')]);
  });

  it('tell how a player did', async () => {
    await open('/players/1/');
    await screen.findByRole('heading', { name: 'Ann Archer' });
    expect(main().textContent).toContain('Best winBen Baker 1700 (180 higher)');
    expect(main().textContent).toContain('Worst lossNot enough rated games');
    expect(main().textContent).toContain('White100% (1)0% (0)0% (0)Black0% (0)50% (1)50% (1)');
    expect(screen.getByRole('img', { name: 'Ratings from Sep 2026 to Dec 2026: Standard 1500 to 1520' })).toBeTruthy();
  });

  it('show one match, and the matches of one competition', async () => {
    await open('/matches/1/');
    expect((await screen.findByRole('heading', { level: 1, name: 'Ann Archer v Ben Baker' })).textContent).toBeTruthy();
    expect(main().textContent).toContain('1–0');
    cleanup();
    await open('/matches/?competition=2');
    await screen.findByRole('table');
    expect(rows()).toEqual(['4 Jan 2024Old CupDan Draper1–0Ann Archer']);
  });

  it('say so when the number belongs to nothing', async () => {
    await open('/players/99/');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });

  it('can try again after a problem', async () => {
    isOffline = true;
    const user = await open('/players/');
    expect((await screen.findByRole('alert')).textContent).toContain('cannot be reached');
    isOffline = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Ann Archer' })).toBeTruthy();
  });
});

describe('the news', () => {
  it('shows a post without anything that could run', async () => {
    await open('/news/simul/');
    const article = await screen.findByRole('article');
    expect(article.querySelector('strong')?.textContent).toBe('Well');
    expect([...article.querySelectorAll('iframe')].map(({ src }) => src)).toEqual(['https://lichess.org/embed/game/a']);
    expect(article.innerHTML).not.toMatch(/script|onerror/);
  });

  it('says so when a post is gone', async () => {
    await open('/news/gone/');
    expect((await screen.findByRole('alert')).textContent).toContain('does not exist');
  });
});

describe('voting', () => {
  it('votes, remembers the name, changes the vote and answers for someone else', async () => {
    const user = await open('/vote/#key');
    await user.selectOptions(await screen.findByLabelText('Your name'), 'Ann Archer');
    await user.click(screen.getByLabelText('Yes'));
    await user.click(screen.getByRole('button', { name: 'Vote' }));
    await user.click(await screen.findByLabelText('No'));
    await user.click(screen.getByRole('button', { name: 'Change my vote' }));
    await waitFor(() => { expect(poll.votes).toContainEqual({ id: 6, name: 'Ann Archer', choice: 1 }); });

    await user.click(await screen.findByRole('button', { name: 'Answer for someone else too' }));
    await user.selectOptions(screen.getByLabelText('Their name'), 'Not in this list');
    await user.type(screen.getByLabelText('Their name'), 'Tim');
    await user.click(screen.getByLabelText('Yes'));
    await user.click(screen.getByRole('button', { name: 'Vote' }));
    await waitFor(() => { expect(poll.votes).toHaveLength(3); });

    const puts = sent.filter(({ method }) => method === 'PUT');
    const device = sent.find(({ path }) => path === '/vote/key')?.headers['Device-Key'];
    expect(device).toMatch(/^[\da-f]{32}$/);
    expect(puts.map(({ body }) => body)).toEqual([
      { name: 'Ann Archer', choice: 0, device }, { name: 'Ann Archer', choice: 1, device }, { name: 'Tim', choice: 0, device, vote: null },
    ]);
    // The next poll already has the name of the phone's owner, not that of the last vote.
    expect(localStorage.getItem('club.voter')).toBe('Ann Archer');
    cleanup();
    poll = { ...poll, votes: [], mine: [] };
    await open('/vote/#key');
    expect((await screen.findByLabelText<HTMLSelectElement>('Your name')).value).toBe('Ann Archer');
  });

  it('shows the team match and the fixtures of that day', async () => {
    await open('/vote/#key');
    expect(await screen.findByRole('heading', { name: 'Team matches that day' })).toBeTruthy();
    expect(main().textContent).toContain('14 January 2027 at 19:30 · Cambs Division 1');
    expect(screen.getAllByRole('link', { name: /^Photograph the score sheet of / })).toHaveLength(1);
    expect(main().textContent).toContain('is waiting for an opponent');
  });

  it('only shows the answers of a closed poll, and needs the whole link', async () => {
    poll.isOpen = 0;
    await open('/vote/#key');
    expect(await screen.findByText('This poll is closed.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Vote' })).toBeNull();
    cleanup();
    await open('/vote/');
    expect(main().textContent).toContain('not complete');
  });
});

describe('a photo of a fixture', () => {
  it('goes to the scanner with one tap on a phone', async () => {
    const kept: string[] = [];
    const assign = vi.fn();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('caches', { open: () => Promise.resolve({ put: (key: string) => { kept.push(key); return Promise.resolve(); } }) });
    vi.stubGlobal('location', { ...location, assign });
    const camera = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const user = await open('/competitions/1/');
    await user.click(await screen.findByRole('link', { name: 'Photograph the score sheet of Ben Baker v Cat Cooper' }));
    const input = camera.mock.contexts[0] as HTMLInputElement;
    expect(input.getAttribute('capture')).toBe('environment');
    camera.mockRestore();
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
    await vi.waitFor(() => { expect(assign).toHaveBeenCalledWith(expect.stringMatching(/scan\/#white=Ben\+Baker&.*&photo=ready$/)); });
    expect(kept).toEqual(['/fixture-photo']);
  });
});
