import type { Notation } from '../../core/recognition/notation';
import type { CastlingSan } from '../../core/recognition/reading';
import type { Reconstruction } from '../../core/reconstruction/reconstruct';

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

export interface SearchRequest {
  /** One sheet, or both players' sheets of the same game. */
  readonly sheets: readonly ReadSheet[];
  /** The first moves of the game, as far as the user has confirmed them. */
  readonly known: readonly string[];
}

export interface FoundGame extends Reconstruction {
  /** One for each sheet. */
  readonly notations: readonly Notation[];
}

export type SearchReply =
  | { readonly type: 'progress'; readonly done: number; readonly total: number }
  | { readonly type: 'found'; readonly game: FoundGame }
  | { readonly type: 'failed'; readonly error: string };
