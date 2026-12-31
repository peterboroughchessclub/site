import type { ReconstructedMove } from './reconstruct';

/**
 * From this probability a move is no longer marked. Measured with everything before it
 * right, about 19 in 20 of these or more are correct on every real sheet.
 */
const SURE = 0.9;

export function isSure({ probability }: ReconstructedMove): boolean {
  return probability >= SURE;
}

/**
 * The moves that deserve a look, counted from 0.
 *
 * @param known how many moves, from the first, the user has confirmed
 */
export function doubtfulMoves(moves: readonly ReconstructedMove[], known: number): number[] {
  return moves.flatMap((move, index) =>
    index >= known && !(isSure(move) && move.matchesInk && !move.says) ? [index] : [],
  );
}
