import type { Competition, Entrant, League, Match, Player, PrivatePlayer, Ratings, RatingKind, Special, TeamMatch } from '../src/core/types';
import { isYes } from '../src/core/club-night';
import { nameOf, withShortSurnames } from '../src/core/short-names';
import { SPECIAL_POINTS } from '../src/core/types';
import { notFound, Refusal, type Env } from './database';
import { choice, day, flag, id, optional, readFields, whole } from './fields';
import { addRow, change, changeRow, deleteRow, TABLES } from './tables';

const PUBLIC_PLAYER = 'id, firstName, lastName, ecfCode, isActive, memberClass, memberExpires, recordStatus';
const COMPETITION = `id, ${Object.keys(TABLES.competitions.fields).join(', ')}`;

/** The latest evenings that are still of interest. The website picks those from today on. */
const NIGHTS = "SELECT id FROM polls WHERE day IS NOT NULL AND competitions <> '[]' ORDER BY day DESC LIMIT 6";

export async function readLeague({ DB }: Env): Promise<League> {
  const [players, competitions, matches, specials, entrants, teamMatches, polls, votes] = await Promise.all([
    DB.prepare(`SELECT ${PUBLIC_PLAYER} FROM players ORDER BY lastName, firstName`).all<Player>(),
    DB.prepare(`SELECT ${COMPETITION} FROM competitions ORDER BY startDate DESC, id DESC`).all<Competition>(),
    DB.prepare('SELECT * FROM matches ORDER BY playedOn DESC, round, board, id').all<Match>(),
    DB.prepare('SELECT * FROM specials').all<Special>(),
    DB.prepare('SELECT * FROM entrants').all<Entrant>(),
    DB.prepare('SELECT * FROM teamMatches ORDER BY playedOn, startsAt, id').all<TeamMatch>(),
    DB.prepare(`SELECT id, day, competitions, options FROM polls WHERE id IN (${NIGHTS}) ORDER BY id DESC`)
      .all<{ id: number; day: string; competitions: string; options: string }>(),
    DB.prepare(`SELECT poll, name, choice FROM votes WHERE poll IN (${NIGHTS})`).all<{ poll: number; name: string; choice: number }>(),
  ]);
  // Anyone can read this answer, so the whole surnames stay in the database.
  const shown = withShortSurnames(players.results);
  return {
    players: shown,
    competitions: competitions.results,
    matches: matches.results,
    specials: specials.results,
    entrants: entrants.results,
    teamMatches: teamMatches.results,
    nights: polls.results.map(({ id: poll, day: on, competitions: filled, options }) => {
      const answers = JSON.parse(options) as string[];
      const coming = votes.results.filter((vote) => vote.poll === poll && isYes(answers[vote.choice] ?? '')).map(({ name }) => name);
      return { poll, day: on, competitions: JSON.parse(filled) as number[], coming: playersCalled(coming, shown) };
    }),
  };
}

/** Voters pick their name from the list of players. Two players with one name are left to the organiser. */
function playersCalled(names: string[], players: Player[]): number[] {
  const byName = Map.groupBy(players.filter(({ isActive }) => isActive === 1), nameOf);
  return names.flatMap((name) => {
    const found = byName.get(name) ?? [];
    return found.length === 1 ? found.map((player) => player.id) : [];
  });
}

export async function readRatings({ DB }: Env): Promise<Ratings> {
  const { results } = await DB.prepare('SELECT * FROM ratings ORDER BY player, kind, month').all<{
    player: number; kind: RatingKind; month: string; rating: number; category: string;
  }>();
  const ratings: Ratings = {};
  for (const { player, kind, month, rating, category } of results) {
    ((ratings[player] ??= {})[kind] ??= []).push([month, rating, category]);
  }
  return ratings;
}

export async function readPrivatePlayers({ DB }: Env): Promise<PrivatePlayer[]> {
  return (await DB.prepare(`SELECT ${PUBLIC_PLAYER}, email, phone, joinedOn, notes, ecfFetchedAt, ecfProblem
    FROM players ORDER BY lastName, firstName`).all<PrivatePlayer>()).results;
}

export async function checkCompetition(env: Env, row: number | null, body: unknown): Promise<void> {
  const before = row ? await competitionOf(env, row) : null;
  const { startDate, endDate, previousSeason } = { ...before, ...(body as Partial<Competition>) };
  if (startDate && endDate && endDate < startDate) throw new Refusal(400, 'It cannot end before it starts');
  if (row && previousSeason === row) throw new Refusal(400, 'The season before must be a different competition');
}

/** A result from the ECF is official. Only its notes may be changed by hand. */
export async function changeMatch(env: Env, row: number, body: unknown): Promise<void> {
  const match = await env.DB.prepare('SELECT fromEcf FROM matches WHERE id = ?').bind(row).first<Match>();
  if (!match) throw notFound();
  await changeRow(env, 'matches', row, body, match.fromEcf ? ['notes'] : undefined);
}

export { addRow, deleteRow };

/** Saves the results table: games by id, and what players got in rounds without one. Null clears it. */
export async function saveGrid(env: Env, competition: number, body: unknown): Promise<void> {
  const { games, specials } = body as { games?: unknown; specials?: unknown };
  const wantedGames = list(games).map((game) =>
    readFields({ id, result: TABLES.matches.fields.result }, game, ['id', 'result']),
  );
  const wantedSpecials = list(specials).map((special) =>
    readFields(
      { player: id, round: whole(1, 200), kind: optional(choice(...Object.keys(SPECIAL_POINTS))) },
      special,
      ['player', 'round', 'kind'],
    ),
  );
  await competitionOf(env, competition);
  const all = JSON.stringify(wantedSpecials);
  await change(env, 'league', [
    env.DB.prepare(
      `UPDATE matches SET result = wanted.value ->> 'result' FROM json_each(?) AS wanted
       WHERE matches.id = wanted.value ->> 'id' AND competition = ? AND fromEcf = 0`,
    ).bind(JSON.stringify(wantedGames), competition),
    // Not in a round where the player did play, and only for someone who is in this competition.
    env.DB.prepare(
      `INSERT INTO specials (competition, player, round, kind)
       SELECT ?1, value ->> 'player', value ->> 'round', value ->> 'kind' FROM json_each(?2)
       WHERE value ->> 'kind' IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM matches WHERE competition = ?1 AND round = value ->> 'round'
           AND result <> 'UNPLAYED' AND value ->> 'player' IN (white, black))
         AND (EXISTS (SELECT 1 FROM entrants WHERE competition = ?1 AND player = value ->> 'player')
           OR EXISTS (SELECT 1 FROM specials WHERE competition = ?1 AND player = value ->> 'player')
           OR EXISTS (SELECT 1 FROM matches WHERE competition = ?1 AND value ->> 'player' IN (white, black)))
       ON CONFLICT DO UPDATE SET kind = excluded.kind`,
    ).bind(competition, all),
    // Last, because someone may be in this competition only through the bye that is cleared here.
    env.DB.prepare(
      `DELETE FROM specials WHERE competition = ? AND (player, round) IN
       (SELECT value ->> 'player', value ->> 'round' FROM json_each(?) WHERE value ->> 'kind' IS NULL)`,
    ).bind(competition, all),
  ]);
}

/** Dates of single games, and of whole rounds. A round's date wins; a game's date may be cleared with null. */
export async function saveDates(env: Env, competition: number, body: unknown): Promise<void> {
  const { games, rounds } = body as { games?: unknown; rounds?: unknown };
  const wantedGames = list(games).map((game) => readFields({ id, playedOn: optional(day) }, game, ['id', 'playedOn']));
  const wantedRounds = list(rounds).map((round) =>
    readFields({ round: whole(1, 200), playedOn: day }, round, ['round', 'playedOn']),
  );
  await competitionOf(env, competition);
  await change(env, 'league', [
    env.DB.prepare(
      `UPDATE matches SET playedOn = wanted.value ->> 'playedOn' FROM json_each(?) AS wanted
       WHERE matches.id = wanted.value ->> 'id' AND competition = ?`,
    ).bind(JSON.stringify(wantedGames), competition),
    env.DB.prepare(
      `UPDATE matches SET playedOn = wanted.value ->> 'playedOn' FROM json_each(?) AS wanted
       WHERE round = wanted.value ->> 'round' AND competition = ?`,
    ).bind(JSON.stringify(wantedRounds), competition),
  ]);
}

/** The games of one round that are still to be played. They replace what was saved for it before, but never a result. */
export async function saveFixtures(env: Env, competition: number, body: unknown): Promise<void> {
  const { round = null, playedOn = null } = readFields({ round: whole(1, 200), playedOn: day }, body, ['round', 'playedOn']);
  const games = list((body as { games?: unknown }).games).map((game) => readFields({ white: id, black: id }, game, ['white', 'black']));
  const players = games.flatMap(({ white, black }) => [white, black]);
  if (games.length === 0) throw new Refusal(400, 'There are no games in this round');
  if (new Set(players).size < players.length) throw new Refusal(400, 'Someone is in this round twice');
  await competitionOf(env, competition);
  await change(env, 'league', [
    env.DB.prepare("DELETE FROM matches WHERE competition = ? AND round = ? AND result = 'UNPLAYED' AND fromEcf = 0").bind(competition, round),
    env.DB.prepare(
      `INSERT INTO matches (competition, white, black, playedOn, round, board)
       SELECT ?, value ->> 'white', value ->> 'black', ?, ?, key + 1 FROM json_each(?)`,
    ).bind(competition, playedOn, round, JSON.stringify(games)),
  ]);
}

export async function saveEntrants(env: Env, competition: number, body: unknown): Promise<void> {
  const { players } = body as { players?: unknown };
  const wanted = list(players).map((player) => readFields({ player: id, isIn: flag }, { player, isIn: 1 })['player']);
  await competitionOf(env, competition);
  await change(env, 'league', [
    env.DB.prepare('DELETE FROM entrants WHERE competition = ?').bind(competition),
    env.DB.prepare(
      `INSERT INTO entrants SELECT DISTINCT ?, players.id FROM players JOIN json_each(?) ON value = players.id
       WHERE isActive = 1`,
    ).bind(competition, JSON.stringify(wanted)),
  ]);
}

export async function competitionOf(env: Env, row: number): Promise<Competition> {
  const found = await env.DB.prepare(`SELECT ${COMPETITION} FROM competitions WHERE id = ?`).bind(row).first<Competition>();
  if (!found) throw notFound();
  return found;
}

function list(value: unknown): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 2000) throw new Refusal(400, 'A list is wrong');
  return value;
}
