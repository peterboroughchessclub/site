import { fenAtPly, type Game } from '../chess/game';
import { legalMoves, parseFen } from '../chess/position';
import type { CastlingSan } from '../recognition/reading';

const KINDS = [
  { san: 'O-O', castles: 'short' },
  { san: 'O-O-O', castles: 'long' },
] as const;

/** The kinds of castling that the rules forbid at this point, for a side that has not castled yet. */
export function impossibleCastling(game: Game, ply: number): CastlingSan[] {
  const before = game.moves.slice(0, ply);
  if (before.some(({ san }, index) => index % 2 === ply % 2 && san.startsWith('O-O'))) return [];
  const legal = legalMoves(parseFen(fenAtPly(game, ply)));
  return KINDS.filter((kind) => legal.every(({ castles }) => castles !== kind.castles)).map(({ san }) => san);
}

/** How many of the first moves can be right if this side castles at `ply`. */
export function movesBeforeCastling(game: Game, ply: number, san: CastlingSan): number {
  const right = san === 'O-O' ? 'K' : 'Q';
  const letter = ply % 2 === 0 ? right : right.toLowerCase();
  for (let count = 1; count <= ply; count++) {
    if (!parseFen(fenAtPly(game, count)).castling.includes(letter)) return count - 1;
  }
  return ply;
}
