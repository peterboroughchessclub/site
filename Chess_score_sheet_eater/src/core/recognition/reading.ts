import type { Candidate } from './notation';

/**
 * What a recogniser made of one cell. Not a move and not text, but a way to ask "how well
 * would this spelling explain the ink?" See docs/architecture.md for why.
 *
 * The handwriting model gives one through `inkReading`: its probabilities for each
 * character, computed once per cell, are enough to score any spelling. `textReading` does
 * the same for plain text, for comparison with general OCR and for tests.
 */
export interface CellReading {
  /** The log-likelihood of the ink if this had been written. */
  logLikelihood(spelling: string): number;
  /** The same if something else was written, about which nothing is known. */
  readonly unrelated: number;
}

/** For a cell with nothing in it, which says nothing about any move. */
export const UNREAD: CellReading = { logLikelihood: () => 0, unrelated: 0 };

export type CastlingSan = 'O-O' | 'O-O-O';

/** So unlikely that anything else goes first. */
const RULED_OUT = -40;

/** For a cell in which the user has recognised castling themselves. */
export function castlingReading(san: CastlingSan): CellReading {
  return {
    logLikelihood: (spelling) => (spelling.replace(/[+#]+$/, '') === san ? 0 : RULED_OUT),
    unrelated: RULED_OUT,
  };
}

/** What an unusual spelling costs, as a log-likelihood. */
const UNUSUAL = 1.5;

/** A move is explained by whichever of its spellings fits best. */
export function scoreCandidate(reading: CellReading, { spellings, unusual }: Candidate): number {
  let best = -Infinity;
  for (const spelling of spellings) best = Math.max(best, reading.logLikelihood(spelling));
  for (const spelling of unusual) best = Math.max(best, reading.logLikelihood(spelling) - UNUSUAL);
  return best;
}
