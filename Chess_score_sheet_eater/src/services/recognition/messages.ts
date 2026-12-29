import type { GrayImage } from '../../core/scoresheet/image';

export interface ReadRequest {
  readonly modelUrl: string;
  readonly cells: readonly GrayImage[];
}

export type ReadReply =
  | { readonly type: 'progress'; readonly done: number; readonly total: number }
  /** The model's scores for each cell, in the same order. See `inkReading`. */
  | { readonly type: 'read'; readonly scores: readonly Float32Array[] }
  | { readonly type: 'failed'; readonly error: string };
