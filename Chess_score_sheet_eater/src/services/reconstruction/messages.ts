import type { Notation } from '../../core/recognition/notation';
import type { CastlingSan } from '../../core/recognition/reading';
import type { Beginning, Clash, ForgottenRows, ReconstructedMove, Reconstruction } from '../../core/reconstruction/reconstruct';

export interface ReadCell {
  /** What the handwriting model made of it, or null for a cell that was not read. */
  readonly scores: Float32Array | null;
  readonly written: boolean;
  /** Set if the user says that this is castling, whatever the model made of it. */
  readonly castles: CastlingSan | null;
}

export interface ReadSheet {
  readonly cells: readonly ReadCell[];
  /** Null means: find out. */
  readonly notation: Notation | null;
}

export interface FoundGame extends Reconstruction {
  /** One for each sheet. */
  readonly notations: readonly Notation[];
}

/** The sheets come first: one, or both players' sheets of the same game. Then any number of questions. */
export type SearchRequest =
  | { readonly type: 'open'; readonly sheets: readonly ReadSheet[] }
  /** With the first moves of the game, as far as they are certain. */
  | { readonly type: 'find'; readonly known: readonly string[] }
  | { readonly type: 'score'; readonly beginnings: readonly (readonly string[])[] }
  | { readonly type: 'clashes'; readonly game: { readonly moves: readonly ReconstructedMove[] } }
  | {
      readonly type: 'rows';
      readonly game: { readonly moves: readonly ReconstructedMove[] };
      readonly ply: number;
      readonly trouble: number;
    };

export type SearchReply =
  | { readonly type: 'progress'; readonly done: number; readonly total: number }
  | { readonly type: 'found'; readonly game: FoundGame }
  | { readonly type: 'scored'; readonly tried: readonly Beginning[] }
  | { readonly type: 'rowsTried'; readonly rows: ForgottenRows }
  | { readonly type: 'clashed'; readonly clashes: readonly Clash[] }
  | { readonly type: 'failed'; readonly error: string };
