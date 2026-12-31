import { applyMove, createGame, positionStatus } from '../chess/game';

/** Asks an engine for White's expected share of the point in a position, from 0 to 1. */
export type WhiteShare = (fen: string) => Promise<number>;

/** The share of the point for whoever has just moved. A finished game needs no engine. */
export async function shareAfter(fen: string, whiteShare: WhiteShare): Promise<number> {
  const status = positionStatus(fen);
  if (status.kind === 'checkmate') return 1;
  if (status.kind === 'draw') return 0.5;
  const white = await whiteShare(fen);
  return fen.split(' ')[1] === 'b' ? white : 1 - white;
}

/**
 * Asks about every position of a game before the answers are needed. The engine then works while the search does.
 * It has to remember its answers, as `PositionJudge` does.
 */
export function askAhead(moves: readonly { readonly san: string }[], whiteShare: WhiteShare): void {
  let fen = createGame().startFen;
  for (const { san } of moves) {
    const played = applyMove(fen, san);
    if (!played) return;
    fen = played.fenAfter;
    // Whoever needs the answer hears of a failure.
    shareAfter(fen, whiteShare).catch(() => undefined);
  }
}
