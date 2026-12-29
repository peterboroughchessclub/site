import type { GrayImage } from '../../core/scoresheet/image';

/** One value for each player. */
export interface Players<T> {
  readonly white: T;
  readonly black: T;
}

export interface NameRequest {
  /** Where the model's files are. */
  readonly folder: string;
  readonly images: Players<GrayImage>;
  /** Names from earlier games. */
  readonly known: readonly string[];
}

export type NameReply =
  /** Null where nothing is written, or nothing that can be read well enough. */
  | { readonly type: 'read'; readonly names: Players<string | null> }
  | { readonly type: 'failed'; readonly error: string };
