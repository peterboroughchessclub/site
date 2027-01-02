import { describe, expect, it } from 'vitest';
import { passwordKey } from '../src/core/password';
import { KEY, NOW, service } from './service';

/** Everything that changes something, or shows something private. A new address belongs here. */
const PRIVATE: [string, string][] = [
  ...['players', 'competitions', 'matches', 'news', 'polls', 'pairingTemplates', 'pollTemplates', 'teamMatches'].flatMap(
    (table): [string, string][] => [['POST', `/edit/${table}`], ['PUT', `/edit/${table}/1`], ['DELETE', `/edit/${table}/1`]],
  ),
  ['GET', '/edit/players'], ['GET', '/edit/news'], ['GET', '/edit/polls'], ['GET', '/edit/templates'],
  ['PUT', '/edit/competitions/1/grid'], ['PUT', '/edit/competitions/1/dates'], ['PUT', '/edit/competitions/1/entrants'], ['PUT', '/edit/competitions/1/fixtures'],
  ['POST', '/edit/competitions/1/update'], ['POST', '/edit/players/1/update'], ['DELETE', '/edit/polls/1/1'],
  ['GET', '/edit/teamMatches'], ['PUT', '/edit/teamMatches'], ['GET', '/me'], ['PUT', '/me/password'], ['DELETE', '/me/session'],
  ['GET', '/users'], ['POST', '/users'], ['PUT', '/users/1'], ['DELETE', '/users/1'],
];

describe('who may do what', () => {
  it.each(PRIVATE)('%s %s needs a sign-in', async (method, path) => {
    const { call, asked } = await service();
    const body = method === 'GET' || method === 'DELETE' ? undefined : {};
    expect((await call(method, path, body)).status).toBe(401);
    expect((await call(method, path, body, { token: 'f'.repeat(64) })).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it('lets only administrators manage accounts', async () => {
    const { boss, helper, signIn } = await service();
    for (const [method, path] of PRIVATE.filter(([, path]) => path.startsWith('/users'))) {
      expect((await helper(method, path, method === 'GET' || method === 'DELETE' ? undefined : {})).status).toBe(403);
    }
    expect((await boss('POST', '/users', { name: 'New', key: KEY })).status).toBe(200);
    expect(await signIn('new')).toMatch(/^[\da-f]{64}$/);
    expect((await boss('POST', '/users', { name: 'NEW', key: KEY })).status).toBe(409);
    expect((await boss('GET', '/users')).data).toEqual([
      { id: 1, name: 'boss', isAdmin: 1 }, { id: 2, name: 'helper', isAdmin: 0 }, { id: 3, name: 'New', isAdmin: 0 },
    ]);
    expect((await boss('DELETE', '/users/1')).status).toBe(409);
  });

  it('keeps email, phone and notes from visitors', async () => {
    const { call, helper } = await service();
    await helper('POST', '/edit/players', { firstName: 'Ann', lastName: 'Lee', email: 'ann@x.test', phone: '123', notes: 'shy' });
    const league = JSON.stringify((await call('GET', '/league')).data);
    expect(league).toContain('Ann');
    for (const secret of ['ann@x.test', '123', 'shy', 'email', 'phone']) expect(league).not.toContain(secret);
    expect((await helper('GET', '/edit/players')).data[0]).toMatchObject({ email: 'ann@x.test', notes: 'shy' });
  });

  it('shows visitors only the first letter of a surname, or as many as tell two people apart', async () => {
    const { call, helper } = await service();
    for (const [firstName, lastName] of [['Florian', 'Biermann'], ['Chris', 'Mitchell'], ['chris', 'Mulholland'], ['Ian', 'Ervin'], ['Ian', 'Ervin'], ['Al', 'Mi'], ['Al', 'Mill'], ['Özer', 'Öz']]) {
      await helper('POST', '/edit/players', { firstName, lastName });
    }
    const { data } = await call('GET', '/league');
    const names = (data.players as { firstName: string; lastName: string }[]).map((player) => `${player.firstName} ${player.lastName}`);
    expect(names.sort()).toEqual(['Al Mi.', 'Al Mil.', 'Chris Mi.', 'Florian B.', 'Ian E.', 'Ian E.', 'chris Mu.', 'Özer Ö.']);
    expect(JSON.stringify(data)).not.toMatch(/Biermann|Mitchell/);
    expect((await helper('GET', '/edit/players')).data).toContainEqual(expect.objectContaining({ lastName: 'Biermann' }));
  });

  it('answers only the website, as far as browsers are concerned', async () => {
    const { call } = await service();
    const { status, headers } = await call('OPTIONS', '/edit/players');
    expect(status).toBe(204);
    expect(headers.get('Access-Control-Allow-Origin')).toBe('https://club.test');
    expect((await call('GET', '/nothing')).headers.get('Access-Control-Allow-Origin')).toBe('https://club.test');
  });
});

describe('signing in', () => {
  it('gives one answer for a wrong name and a wrong password', async () => {
    const { call } = await service();
    const wrongName = await call('POST', '/sign-in', { name: 'nobody', key: KEY });
    const wrongKey = await call('POST', '/sign-in', { name: 'boss', key: 'b'.repeat(64) });
    expect(wrongName.status).toBe(401);
    expect(wrongKey).toMatchObject({ status: 401, data: wrongName.data });
  });

  it('stops someone who keeps trying', async () => {
    const { call, limits } = await service();
    limits.signIns = false;
    expect((await call('POST', '/sign-in', { name: 'boss', key: KEY })).status).toBe(429);
  });

  it('ends after thirty days, and on signing out', async () => {
    const { call, signIn, as } = await service();
    const token = await signIn('boss');
    const later = new Date(NOW.getTime() + 31 * 24 * 3600 * 1000);
    expect((await call('GET', '/me', undefined, { token })).data.name).toBe('boss');
    expect((await call('GET', '/me', undefined, { token, now: later })).status).toBe(401);
    await as(token)('DELETE', '/me/session');
    expect((await as(token)('GET', '/me')).status).toBe(401);
  });

  it('ends everywhere when the password changes', async () => {
    const { helper, boss, call } = await service();
    const key = 'c'.repeat(64);
    expect((await helper('PUT', '/me/password', { oldKey: key, key })).status).toBe(403);
    expect((await helper('PUT', '/me/password', { oldKey: KEY, key })).status).toBe(204);
    expect((await helper('GET', '/me')).status).toBe(401);
    const { token } = (await call('POST', '/sign-in', { name: 'helper', key })).data;
    expect((await boss('PUT', '/users/2', { key: KEY })).status).toBe(204);
    expect((await call('GET', '/me', undefined, { token })).status).toBe(401);
  });

  it('stores nothing that signs anyone in', async () => {
    const { sql, signIn } = await service();
    const token = await signIn('boss');
    const stored = JSON.stringify([sql.prepare('SELECT * FROM users').all(), sql.prepare('SELECT * FROM sessions').all()]);
    expect(stored).not.toContain(KEY);
    expect(stored).not.toContain(token);
  });

  it('makes a key from a password, different for each name', async () => {
    const key = await passwordKey(' Boss ', 'correct horse');
    expect(key).toMatch(/^[\da-f]{64}$/);
    expect(await passwordKey('boss', 'correct horse')).toBe(key);
    expect(await passwordKey('helper', 'correct horse')).not.toBe(key);
  });
});
