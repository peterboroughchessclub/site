import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { League, PrivatePlayer } from '../src/core/types';
import { service } from './service';

/**
 * Compares with the earlier website on all its saved ECF pages. They name people, so they are not in this
 * repository: set PCC to the folder of the Django project to run this.
 */
const folder = process.env['PCC'] ?? '';

interface Saved {
  players: { key: string; first_name: string; last_name: string }[];
  competitions: {
    name: string; start_date: string; external_url: string;
    games: { round: number; white: string; black: string; result: string; date: string }[];
  }[];
}

it.skipIf(!existsSync(`${folder}/seed/pages`))('reads every saved page as the earlier website did', async () => {
  const saved = JSON.parse(readFileSync(`${folder}/club/fixtures_peterborough.json`, 'utf8')) as Saved;
  const nameOf = new Map(saved.players.map((player) => [player.key, `${player.first_name} ${player.last_name}`]));
  const { helper, pages, call } = await service();
  // Pages with codes first, so that names on the others find the player.
  const order = saved.competitions.toSorted((a, b) => Number(b.external_url.includes('swiss')) - Number(a.external_url.includes('swiss')));
  for (const [i, competition] of order.entries()) {
    const { name, start_date: startDate, external_url: externalUrl } = competition;
    pages.set(externalUrl, readFileSync(`${folder}/seed/pages/${/LN\d+/.exec(externalUrl)?.[0] ?? ''}.html`, 'utf8'));
    await helper('POST', '/edit/competitions', { name, startDate, externalUrl });
    const { data } = await helper('POST', `/edit/competitions/${String(i + 1)}/update`);
    expect([name, data.gamesAdded]).toEqual([name, competition.games.length]);
  }
  const league = (await call('GET', '/league')).data as League;
  const playerName = new Map(((await helper('GET', '/edit/players')).data as PrivatePlayer[]).map(({ id, firstName, lastName }) => [id, `${firstName} ${lastName}`]));
  for (const [i, { games }] of order.entries()) {
    const mine = league.matches
      .filter(({ competition }) => competition === i + 1)
      .map((m) => [m.round, playerName.get(m.white), playerName.get(m.black), m.result, m.playedOn].join());
    const theirs = games.map((g) => [g.round, nameOf.get(g.white), nameOf.get(g.black), g.result, g.date].join());
    expect(mine.sort()).toEqual(theirs.sort());
  }
  expect(league.players).toHaveLength(saved.players.length);
  expect(league.matches).toHaveLength(saved.competitions.reduce((sum, { games }) => sum + games.length, 0));
});
