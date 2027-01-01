import { ratingKind, ratingOn, roundHalfEven } from './ratings';
import { outcomeFor, type Outcome } from './standings';
import type { Competition, League, Match, Player, Ratings } from './types';

/** A game as one of its players sees it. */
export interface PlayedGame {
  match: Match;
  isWhite: boolean;
  outcome: Outcome;
  opponent: Player;
  opponentRating: number | null;
  /** The opponent's rating less the player's own. */
  difference: number | null;
}

export interface Rival {
  opponent: Player;
  games: number;
  results: Record<Outcome, number>;
}

export interface PlayerReport {
  matches: Match[];
  games: PlayedGame[];
  averageOpponent: number | null;
  /** Against the highest rated opponent, compared with the player's own rating that month. */
  bestWin: PlayedGame | null;
  worstLoss: PlayedGame | null;
  topRival: Rival | null;
  competitions: Competition[];
}

export function playerReport(league: League, ratings: Ratings, id: number): PlayerReport {
  const players = new Map(league.players.map((player) => [player.id, player]));
  const competitions = new Map(league.competitions.map((competition) => [competition.id, competition]));
  const matches = league.matches.filter(({ white, black }) => white === id || black === id);

  const games = matches.flatMap((match): PlayedGame[] => {
    const isWhite = match.white === id;
    const opponent = players.get(isWhite ? match.black : match.white);
    const competition = competitions.get(match.competition);
    if (match.result === 'UNPLAYED' || !opponent || !competition) return [];
    const kind = ratingKind(competition);
    const own = ratingOn(ratings, id, match.playedOn, kind);
    const opponentRating = ratingOn(ratings, opponent.id, match.playedOn, kind);
    const difference = own !== null && opponentRating !== null ? opponentRating - own : null;
    return [{ match, isWhite, outcome: outcomeFor(match, isWhite), opponent, opponentRating, difference }];
  });

  const rated = (outcome: Outcome) =>
    games
      .filter((game) => game.outcome === outcome && game.difference !== null)
      .sort((a, b) => (b.difference ?? 0) - (a.difference ?? 0));
  const rivals = new Map<number, Rival>();
  for (const { opponent, outcome } of games) {
    const rival = rivals.get(opponent.id) ?? { opponent, games: 0, results: { win: 0, draw: 0, loss: 0 } };
    rival.games++;
    rival.results[outcome]++;
    rivals.set(opponent.id, rival);
  }
  const opponents = games.flatMap(({ opponentRating }) => opponentRating ?? []);
  const played = new Set(games.map(({ match }) => match.competition));
  return {
    matches,
    games,
    averageOpponent: opponents.length ? roundHalfEven(opponents.reduce((a, b) => a + b) / opponents.length) : null,
    bestWin: rated('win')[0] ?? null,
    worstLoss: rated('loss').at(-1) ?? null,
    topRival: [...rivals.values()].sort((a, b) => b.games - a.games || (a.opponent.lastName < b.opponent.lastName ? -1 : 1))[0] ?? null,
    competitions: league.competitions.filter((competition) => played.has(competition.id)).sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
}
