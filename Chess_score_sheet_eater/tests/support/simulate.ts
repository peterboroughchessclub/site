/** Turns a known game into the kind of text a poor reader makes of a careless writer. */
import { legalMoves, parseFen } from '../../src/core/chess/position';
import type { Game } from '../../src/core/chess/game';
import type { Entry } from '../../src/core/reconstruction/reconstruct';
import { textReading } from '../../src/core/recognition/text-score';

export interface Errors {
  /** The chance that each character is misread, lost, or followed by a stray one. */
  readonly misread: number;
  /** The chance of each kind of slip by the writer, per move. */
  readonly slips?: number;
}

export function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

const ANY = 'abcdefghNBRQKO12345678x+-';

export function simulate(game: Game, { misread, slips = 0 }: Errors, next: () => number): Entry[] {
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const noisy = (text: string) =>
    [...text]
      .map((char) => {
        if (next() >= misread) return char;
        const kind = next();
        if (kind < 0.25) return '';
        return (kind < 0.35 ? char : '') + (pick([...ANY]) ?? '');
      })
      .join('');

  let fen = game.startFen;
  return game.moves.flatMap((move) => {
    // People often leave out the x and the check sign.
    let written = move.san;
    if (next() < 0.5) written = written.replace(/[x+#]/g, '');
    const before = fen;
    fen = move.fenAfter;
    const entry = (text: string): Entry => ({ reading: textReading(noisy(text)), written: true });
    if (next() < slips) {
      const kind = Math.floor(next() * 3);
      if (kind === 0) return [];
      if (kind === 1) return [entry(written), entry(written)];
      written = pick(legalMoves(parseFen(before)))?.san ?? written;
    }
    return [entry(written)];
  });
}
