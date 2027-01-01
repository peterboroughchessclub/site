import { byName, performance, ratingKind, ratingOn } from './ratings';
import { SPECIAL_POINTS, type Competition, type League, type Match, type Player, type Ratings, type SpecialKind } from './types';

/** With fewer rated opponents a performance rating means nothing. */
const FEWEST_FOR_PERFORMANCE = 4;

export interface Standing {
  player: Player;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  /** How many byes and club results, and the points they gave. These are not games. */
  specials: number;
  specialPoints: number;
  points: number;
}

export type Outcome = 'win' | 'draw' | 'loss';

export type Cell =
  | { type: 'game'; match: Match; isWhite: boolean; opponent: Player; opponentRank: number; outcome: Outcome }
  | { type: 'special'; kind: SpecialKind; points: number };

export interface CrossTable {
  rounds: number[];
  /** `cells` has a list for each round: empty, or one thing, or two games if someone played twice that evening. */
  rows: (Standing & { rank: number; rating: number | null; performance: number | null; cells: Cell[][] })[];
}

/** Most points first, then fewest games, then most wins, then the name. */
export function standings(league: League, competition: number): Standing[] {
  const players = new Map(league.players.map((player) => [player.id, player]));
  const table = new Map<number, Standing>();
  const row = (id: number): Standing => {
    const player = players.get(id);
    if (!player) throw new Error(`Player ${String(id)} is missing`);
    const found = table.get(id) ?? {
      player, played: 0, wins: 0, draws: 0, losses: 0, specials: 0, specialPoints: 0, points: 0,
    };
    table.set(id, found);
    return found;
  };

  for (const match of playedIn(league, competition)) {
    for (const isWhite of [true, false]) {
      const side = row(isWhite ? match.white : match.black);
      const outcome = outcomeFor(match, isWhite);
      side.played++;
      side[outcome === 'win' ? 'wins' : outcome === 'draw' ? 'draws' : 'losses']++;
      side.points += pointsFor(outcome);
    }
  }
  for (const special of league.specials) {
    if (special.competition !== competition) continue;
    const entry = row(special.player);
    entry.specials++;
    entry.specialPoints += SPECIAL_POINTS[special.kind];
    entry.points += SPECIAL_POINTS[special.kind];
  }
  // Without a row, a newcomer would have no place for the bye that is often their first result.
  for (const entrant of league.entrants) if (entrant.competition === competition) row(entrant.player);

  return [...table.values()].sort(
    (a, b) => b.points - a.points || a.played - b.played || b.wins - a.wins || byName(a.player, b.player),
  );
}

export function crossTable(league: League, competition: Competition, ratings: Ratings, today: string): CrossTable {
  const table = standings(league, competition.id);
  const rankOf = new Map(table.map(({ player }, i) => [player.id, i + 1]));
  const playerOf = new Map(table.map(({ player }) => [player.id, player]));
  const kind = ratingKind(competition);
  const day = competition.endDate ?? competition.startDate ?? today;
  const ratingOf = new Map(table.map(({ player }) => [player.id, ratingOn(ratings, player.id, day, kind)]));

  const rounds = new Set<number>();
  const cells = new Map<string, Cell[]>();
  const faced = new Map<number, { opponents: number[]; score: number }>();
  for (const { player, round, kind } of league.specials.filter((special) => special.competition === competition.id)) {
    rounds.add(round);
    cells.set(`${String(player)}/${String(round)}`, [{ type: 'special', kind, points: SPECIAL_POINTS[kind] }]);
  }
  // After the specials, so that a real game wins over a bye left behind in the same round.
  for (const match of playedIn(league, competition.id)) {
    for (const isWhite of [true, false]) {
      const [me, other] = isWhite ? [match.white, match.black] : [match.black, match.white];
      const outcome = outcomeFor(match, isWhite);
      const opponent = playerOf.get(other);
      if (match.round && opponent) {
        rounds.add(match.round);
        const opponentRank = rankOf.get(other) ?? 0;
        const key = `${String(me)}/${String(match.round)}`;
        const games = cells.get(key)?.filter(({ type }) => type === 'game') ?? [];
        cells.set(key, [...games, { type: 'game', match, isWhite, opponent, opponentRank, outcome }]);
      }
      const rating = ratingOf.get(other);
      if (!rating) continue;
      const sofar = faced.get(me) ?? { opponents: [], score: 0 };
      sofar.opponents.push(rating);
      sofar.score += pointsFor(outcome);
      faced.set(me, sofar);
    }
  }

  const order = [...rounds].sort((a, b) => a - b);
  return {
    rounds: order,
    rows: table.map((standing, i) => {
      const { opponents, score } = faced.get(standing.player.id) ?? { opponents: [], score: 0 };
      return {
        ...standing,
        rank: i + 1,
        rating: ratingOf.get(standing.player.id) ?? null,
        performance: opponents.length >= FEWEST_FOR_PERFORMANCE ? performance(opponents, score) : null,
        cells: order.map((round) => cells.get(`${String(standing.player.id)}/${String(round)}`) ?? []),
      };
    }),
  };
}

/** The table from the top, then those whose first game is still to be played. */
export function participants(league: League, competition: number): Player[] {
  const inTable = standings(league, competition).map(({ player }) => player);
  const waiting = new Set(league.matches.filter((match) => match.competition === competition).flatMap(({ white, black }) => [white, black]));
  for (const { id } of inTable) waiting.delete(id);
  return [...inTable, ...league.players.filter(({ id }) => waiting.has(id)).sort(byName)];
}

export function playedIn({ matches }: League, competition: number | null): Match[] {
  return matches.filter((match) => match.competition === competition && match.result !== 'UNPLAYED');
}

export function outcomeFor({ result }: Match, isWhite: boolean): Outcome {
  if (result === '0.5-0.5') return 'draw';
  return (result === '1-0') === isWhite ? 'win' : 'loss';
}

function pointsFor(outcome: Outcome): number {
  return outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
}
