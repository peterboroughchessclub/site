/** Turns raw engine output into what a chess player expects to read. */
import { Chess } from 'chess.js';
import type { Score } from './uci';

/** Engines score for the side to move; players expect plus to mean White is better. */
export function forWhite(score: Score, fen: string): Score {
  return fen.split(' ')[1] === 'b' ? { ...score, value: -score.value } : score;
}

/** Formats a score that is already from White's point of view: +0.35, -1.20, M3, -M2. */
export function formatScore({ kind, value }: Score): string {
  if (kind === 'mate') return `${value < 0 ? '-' : ''}M${Math.abs(value)}`;
  const pawns = (Math.abs(value) / 100).toFixed(2);
  if (pawns === '0.00') return pawns;
  return `${value > 0 ? '+' : '-'}${pawns}`;
}

/**
 * White's expected share of the point, from 0 to 1. The curve is the one Lichess
 * fitted to real games. It flattens as the lead grows: going from +8 to +9 changes
 * far less than going from 0 to +1.
 */
export function whiteShare({ kind, value }: Score): number {
  if (kind === 'mate') return value > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-0.00368208 * value));
}

/** Converts a line from UCI (g1f3) to numbered SAN ("12. Nf3 Nc6 13. d4"). */
export function formatLine(fen: string, pv: readonly string[], maxMoves = 10): string {
  const chess = new Chess(fen);
  const parts: string[] = [];
  for (const uci of pv.slice(0, maxMoves)) {
    const number = chess.moveNumber();
    const isWhite = chess.turn() === 'w';
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci.length > 4 && { promotion: uci.slice(4) }),
      });
      const prefix = isWhite ? `${number}. ` : parts.length === 0 ? `${number}... ` : '';
      parts.push(prefix + move.san);
    } catch {
      break;
    }
  }
  return parts.join(' ');
}
