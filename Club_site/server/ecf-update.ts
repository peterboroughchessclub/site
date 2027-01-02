import { addDays, today } from '../src/core/days';
import { EcfError, layoutOf, mergeGames, profileUrl, readEvent, readProfile, readSwiss } from '../src/core/ecf';
import { readTeamMatches, TEAM_MATCHES_BODY, TEAM_MATCHES_URL } from '../src/core/team-matches';
import type { Competition, Match, Special } from '../src/core/types';
import { notFound, Refusal, type Env } from './database';
import { competitionOf } from './league';
import { change } from './tables';

/**
 * Brings results, ratings and memberships from the ECF's website. Browsers may not read that website from another,
 * so this runs here. Each run fetches little, to be a good guest and to stay inside Cloudflare's limits.
 */
export type Fetch = (url: string, options: RequestInit) => Promise<Response>;

const PLAYERS_PER_RUN = 2;

/** One step of the timed update: what has waited longest. Call it a few times an hour. */
export async function updateSome(env: Env, fetchPage: Fetch, now: Date): Promise<void> {
  const day = today(now);
  const competition = await env.DB.prepare(
    `SELECT id FROM competitions WHERE isActive = 1 AND kind = 'LEAGUE' AND externalUrl LIKE '%/list-games-%'
       AND coalesce(ecfTriedAt, '') < ? ORDER BY ecfTriedAt LIMIT 1`,
  )
    .bind(addDays(day, -1) + now.toISOString().slice(10))
    .first<{ id: number }>();
  const players = await env.DB.prepare(
    // Ratings are new every month, but a membership may be renewed any day. So whoever plays is looked up weekly.
    `SELECT id FROM players WHERE isActive = 1 AND ecfCode IS NOT NULL AND coalesce(ecfTriedAt, '') <
       CASE WHEN EXISTS (SELECT 1 FROM matches WHERE players.id IN (white, black) AND playedOn >= ?) THEN ? ELSE ? END
     ORDER BY ecfTriedAt LIMIT ?`,
  )
    .bind(addDays(day, -365), addDays(day, -7), addDays(day, -30), PLAYERS_PER_RUN)
    .all<{ id: number }>();

  const teams = await env.DB.prepare("SELECT id FROM teamUpdates WHERE coalesce(ecfTriedAt, '') < ?")
    .bind(addDays(day, -1) + now.toISOString().slice(10))
    .first();

  // One after the other. A page that fails is noted with its row, and the next one still gets its turn.
  const jobs = [
    ...(competition ? [() => updateCompetition(env, fetchPage, competition.id, now)] : []),
    ...players.results.map(({ id }) => () => updatePlayer(env, fetchPage, id, now)),
    ...(teams ? [() => updateTeamMatches(env, fetchPage, now)] : []),
  ];
  for (const job of jobs) {
    try {
      await job();
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
    }
  }
}

export async function updateCompetition(env: Env, fetchPage: Fetch, id: number, now: Date) {
  const competition = await competitionOf(env, id);
  return noting(env, 'competitions', id, now, async () => {
    if (!layoutOf(competition.externalUrl)) throw new EcfError('This competition has no link to its games on the ECF website');
    const { page, url } = await read(fetchPage, competition.externalUrl);
    return storeResults(env, competition, page, url);
  });
}

async function storeResults(env: Env, competition: Competition, page: string, url: string) {
  const [players, matches, specials] = await Promise.all([
    env.DB.prepare('SELECT id, firstName, lastName, ecfCode FROM players').all<{
      id: number; firstName: string; lastName: string; ecfCode: string | null;
    }>(),
    env.DB.prepare('SELECT * FROM matches WHERE competition = ?').bind(competition.id).all<Match>(),
    env.DB.prepare('SELECT * FROM specials WHERE competition = ?').bind(competition.id).all<Special>(),
  ]);
  const dates = new Map(matches.results.flatMap(({ round, playedOn }) => (round && playedOn ? [[round, playedOn] as const] : [])));
  // The ECF answers some links to one kind of page with the other kind.
  const isEvent = layoutOf(url) === 'event';
  const found = isEvent ? readEvent(page) : readSwiss(page, competition.startDate, dates);
  if (found.games.length === 0) throw new EcfError('The ECF page shows no games');

  const byKey = new Map(
    players.results.map((player) => [isEvent ? `${player.firstName} ${player.lastName}` : player.ecfCode, player.id]),
  );
  let next = Math.max(0, ...players.results.map(({ id }) => id)) + 1;
  const newPlayers = found.players
    .filter(({ key }) => !byKey.has(key))
    // If two updates give out one number at the same time, the second is refused as a whole and can be repeated.
    .map(({ key, firstName, lastName, ecfCode }) => {
      byKey.set(key, next);
      return { id: next++, firstName, lastName, ecfCode };
    });
  const playerOf = new Map([...byKey].flatMap(([key, id]) => (key ? [[key, id] as const] : [])));
  const merge = mergeGames(matches.results, specials.results, found.games, playerOf);

  if (newPlayers.length || merge.added.length || merge.changed.length || merge.clearedByes.length) {
    await change(env, 'league', [
      env.DB.prepare(
        `INSERT INTO players (id, firstName, lastName, ecfCode)
         SELECT value ->> 'id', value ->> 'firstName', value ->> 'lastName', value ->> 'ecfCode' FROM json_each(?)`,
      ).bind(JSON.stringify(newPlayers)),
      env.DB.prepare(
        `INSERT INTO matches (competition, externalUrl, white, black, result, fromEcf, playedOn, round)
         SELECT ?, ?, value ->> 'white', value ->> 'black', value ->> 'result', 1, value ->> 'playedOn', value ->> 'round'
         FROM json_each(?)`,
      ).bind(competition.id, competition.externalUrl, JSON.stringify(merge.added)),
      env.DB.prepare(
        `UPDATE matches SET result = wanted.value ->> 'result', playedOn = wanted.value ->> 'playedOn', fromEcf = 1
         FROM json_each(?) AS wanted WHERE matches.id = wanted.value ->> 'id'`,
      ).bind(JSON.stringify(merge.changed)),
      env.DB.prepare(
        `DELETE FROM specials WHERE competition = ? AND (player, round) IN
         (SELECT value ->> 'player', value ->> 'round' FROM json_each(?))`,
      ).bind(competition.id, JSON.stringify(merge.clearedByes)),
    ]);
  }
  return {
    playersAdded: newPlayers.length,
    gamesAdded: merge.added.length,
    resultsChanged: merge.results,
    byesCleared: merge.clearedByes.length,
  };
}

export async function updatePlayer(env: Env, fetchPage: Fetch, id: number, now: Date) {
  const player = await env.DB.prepare('SELECT ecfCode FROM players WHERE id = ?').bind(id).first<{ ecfCode: string | null }>();
  if (!player) throw notFound();
  return noting(env, 'players', id, now, async () => {
    if (!player.ecfCode) throw new EcfError('This player has no ECF code');
    const { page } = await read(fetchPage, profileUrl(player.ecfCode));
    const profile = readProfile(page);
    await change(env, ['ratings', 'league'], [
      env.DB.prepare(
        `INSERT INTO ratings (player, kind, month, rating, category)
         SELECT ?, value ->> 'kind', value ->> 'month', value ->> 'rating', value ->> 'category' FROM json_each(?) WHERE true
         ON CONFLICT DO UPDATE SET rating = excluded.rating, category = excluded.category
         WHERE rating <> excluded.rating OR category <> excluded.category`,
      ).bind(id, JSON.stringify(profile.ratings)),
      env.DB.prepare('UPDATE players SET memberClass = ?, memberExpires = ?, recordStatus = ?, ecfFetchedAt = ? WHERE id = ?').bind(
        profile.memberClass, profile.memberExpires, profile.recordStatus, now.toISOString(), id,
      ),
    ]);
    return { ratings: profile.ratings.length };
  });
}

/** All the club's teams at once. Past matches are left as they were. */
export async function updateTeamMatches(env: Env, fetchPage: Fetch, now: Date) {
  return noting(env, 'teamUpdates', 1, now, async () => {
    const { page } = await read(fetchPage, TEAM_MATCHES_URL, TEAM_MATCHES_BODY);
    const day = today(now);
    const matches = readTeamMatches(page, day);
    await change(env, 'league', [
      env.DB.prepare('DELETE FROM teamMatches WHERE fromEcf = 1 AND playedOn >= ?').bind(day),
      env.DB.prepare(
        `INSERT INTO teamMatches (competition, home, away, playedOn, startsAt, venue, fromEcf)
         SELECT value ->> 'competition', value ->> 'home', value ->> 'away', value ->> 'playedOn', value ->> 'startsAt', value ->> 'venue', 1
         FROM json_each(?)`,
      ).bind(JSON.stringify(matches)),
    ]);
    return { teamMatches: matches.length };
  });
}

/** Notes the time first, so that a row that always fails cannot keep the others waiting. */
async function noting<T>(env: Env, table: 'players' | 'competitions' | 'teamUpdates', id: number, now: Date, work: () => Promise<T>): Promise<T> {
  await env.DB.prepare(`UPDATE ${table} SET ecfTriedAt = ?, ecfProblem = '' WHERE id = ?`).bind(now.toISOString(), id).run();
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof EcfError)) throw error;
    await env.DB.prepare(`UPDATE ${table} SET ecfProblem = ? WHERE id = ?`).bind(error.message, id).run();
    throw new Refusal(502, error.message);
  }
}

/** Asks for a page, or sends a question if there is one. */
async function read(fetchPage: Fetch, url: string, question?: string): Promise<{ page: string; url: string }> {
  let response: Response;
  try {
    response = await fetchPage(url, {
      headers: { 'User-Agent': 'chess-club-website', Accept: question ? 'application/json' : 'text/html', ...(question && { 'Content-Type': 'application/json' }) },
      ...(question && { method: 'POST', body: question }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new EcfError('The ECF website cannot be reached');
  }
  if (!response.ok) throw new EcfError(`The ECF website answered ${String(response.status)}`);
  return { page: await response.text(), url: response.url || url };
}
