import { describe, expect, it } from 'vitest';
import { service } from './service';

const PHONE = '1'.repeat(32);
const OTHER = '2'.repeat(32);

async function withPoll() {
  const all = await service();
  const { token } = (await all.helper('POST', '/edit/polls', { title: 'Thursday', options: ['Yes', 'No'] })).data;
  const vote = async (name: string, choice: number, device = PHONE, target?: number | null) =>
    all.call('PUT', `/vote/${token}`, { name, choice, device, ...(target === undefined ? {} : { vote: target }) });
  const votes = async () =>
    (await all.call('GET', `/vote/${token}`)).data.votes.map(({ name, choice }: { name: string; choice: number }) => [name, choice]);
  return { ...all, token, vote, votes };
}

describe('voting', () => {
  it('needs no sign-in, only the link', async () => {
    const { call, vote, votes } = await withPoll();
    expect((await vote('Ann', 0)).data).toMatchObject({ title: 'Thursday', votes: [{ name: 'Ann' }], mine: [1] });
    expect(await votes()).toEqual([['Ann', 0]]);
    expect((await call('GET', '/vote/wrong')).status).toBe(404);
  });

  it('corrects a name instead of adding a voter', async () => {
    const { vote, votes } = await withPoll();
    await vote('Anm', 0);
    await vote('Ann', 1);
    expect(await votes()).toEqual([['Ann', 1]]);
  });

  it('lets one phone answer for a child, and change either answer', async () => {
    const { vote, votes } = await withPoll();
    await vote('Ann', 0);
    const { mine } = (await vote('Kid', 0, PHONE, null)).data;
    expect(mine).toEqual([1, 2]);
    await vote('Kid', 1, PHONE, 2);
    await vote('Ann', 1);
    expect(await votes()).toEqual([['Ann', 1], ['Kid', 1]]);
  });

  it('counts one name once, also from a new phone and in other letters', async () => {
    const { vote, votes } = await withPoll();
    await vote('Ann', 0);
    await vote('ANN', 1, OTHER);
    expect(await votes()).toEqual([['ANN', 1]]);
    // Renaming to a name that has voted joins the two.
    await vote('Bob', 0);
    await vote('ann', 0);
    expect(await votes()).toEqual([['ann', 0]]);
  });

  it('does not let a phone change the vote of another by its number', async () => {
    const { vote, votes } = await withPoll();
    await vote('Ann', 0);
    await vote('Eve', 1, OTHER, 1);
    expect(await votes()).toEqual([['Ann', 0], ['Eve', 1]]);
  });

  it('tells nobody the keys of the phones', async () => {
    const { vote, call, token, sql } = await withPoll();
    await vote('Ann', 0);
    expect(JSON.stringify((await call('GET', `/vote/${token}`, undefined, { device: OTHER })).data)).not.toContain('device');
    expect(JSON.stringify(sql.prepare('SELECT * FROM votes').all())).not.toContain(PHONE);
    expect((await call('GET', `/vote/${token}`, undefined, { device: PHONE })).data.mine).toEqual([1]);
  });

  it('refuses what is not an answer, a closed poll, and a flood', async () => {
    const { vote, helper, limits } = await withPoll();
    expect((await vote('Ann', 2)).status).toBe(400);
    expect((await vote(' ', 0)).status).toBe(400);
    expect((await vote('Ann', 0, 'x')).status).toBe(400);
    await helper('PUT', '/edit/polls/1', { isOpen: false });
    expect((await vote('Ann', 0)).status).toBe(409);
    await helper('PUT', '/edit/polls/1', { isOpen: true });
    limits.votes = false;
    expect((await vote('Ann', 0)).status).toBe(429);
  });

  it('can be tidied by an editor', async () => {
    const { vote, votes, helper, token, call } = await withPoll();
    await vote('Ann', 0);
    expect((await helper('GET', '/edit/polls')).data).toMatchObject([{ title: 'Thursday', token, votes: 1 }]);
    await helper('DELETE', '/edit/polls/1/1');
    expect(await votes()).toEqual([]);
    await helper('DELETE', '/edit/polls/1');
    expect((await call('GET', `/vote/${token}`)).status).toBe(404);
  });
});
