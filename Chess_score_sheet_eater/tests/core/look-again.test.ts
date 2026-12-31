import { describe, expect, it, vi } from 'vitest';
import { gameFromMoves } from '../../src/core/chess/game';
import { doubtfulMoves } from '../../src/core/reconstruction/doubts';
import { lookAgain } from '../../src/core/reconstruction/look-again';
import type { Beginning, ReconstructedMove, Reconstruction } from '../../src/core/reconstruction/reconstruct';

const move = (san: string, lookalikes: string[] = []): ReconstructedMove => ({
  san,
  cells: [0],
  probability: 1,
  alternatives: [],
  matchesInk: true,
  lookalikes,
});
const gameOf = (moves: ReconstructedMove[], score: number): Reconstruction => ({ moves, unused: [], score, conflict: 0 });
const sans = ({ moves }: Reconstruction) => moves.map(({ san }) => san).join(' ');

/** After 1. e4 e5 2. Qh5 Nc6 the queen is given away on g6. */
const OPENING = [move('e4'), move('e5'), move('Qh5'), move('Nc6')];
const blunder = gameFromMoves(['e4', 'e5', 'Qh5', 'Nc6', 'Qg6']).moves.at(-1)?.fenAfter;
const whiteShare = (fen: string) => Promise.resolve(fen === blunder ? 0.05 : 0.5);
const LOST = [...OPENING, move('Qg6', ['Qg5'])];

/** Scores each beginning by its last move. */
const scoring = (scores: Record<string, number>) =>
  vi.fn((beginnings: readonly (readonly string[])[]) =>
    Promise.resolve(beginnings.map((moves): Beginning => ({ score: scores[moves.at(-1) ?? ''] ?? -99, moves }))),
  );

describe('lookAgain', () => {
  it('replaces a certain move that gives a piece away, if another fits about as well', async () => {
    const search = vi.fn(() => Promise.resolve(gameOf([...OPENING, move('Qg5')], -11)));
    const again = await lookAgain(gameOf(LOST, -10), { known: 0, whiteShare, search, score: scoring({ Qg6: -10, Qg5: -11 }) });
    expect(search).toHaveBeenCalledExactlyOnceWith(['e4', 'e5', 'Qh5', 'Nc6', 'Qg5']);
    expect(sans(again)).toBe('e4 e5 Qh5 Nc6 Qg5');
    // The ink alone said something else, so the user is asked.
    expect(doubtfulMoves(again.moves, 0)).toEqual([4]);
    expect(again.moves[4]?.alternatives[0]?.san).toBe('Qg6');
  });

  it('believes in a blunder that is written clearly', async () => {
    const found = gameOf(LOST, -10);
    const search = vi.fn();
    expect(await lookAgain(found, { known: 0, whiteShare, search, score: scoring({ Qg6: -10, Qg5: -25 }) })).toEqual(found);
    expect(search).not.toHaveBeenCalled();
  });

  it('keeps a move if the rest of the sheet only makes sense after it', async () => {
    const search = () => Promise.resolve(gameOf([...OPENING, move('Qg5')], -30));
    const again = await lookAgain(gameOf(LOST, -10), { known: 0, whiteShare, search, score: scoring({ Qg6: -10, Qg5: -11 }) });
    expect(sans(again)).toBe('e4 e5 Qh5 Nc6 Qg6');
  });

  it('finds the same with help from several workers, and asks nothing twice', async () => {
    const doubtful = OPENING.map((own) => ({ ...own, probability: 0.6, alternatives: [{ san: 'a3', probability: 0.4 }] }));
    const found = gameOf(doubtful, -10);
    const scores = { e4: -1, e5: -1, Qh5: -1, Nc6: -1, a3: -20 };
    const [alone, helped] = [scoring(scores), scoring(scores)];
    const judging = { known: 0, whiteShare, search: vi.fn() };
    const expected = await lookAgain(found, { ...judging, score: alone });
    expect(await lookAgain(found, { ...judging, score: helped, ahead: 3 })).toEqual(expected);
    expect(helped.mock.calls).toEqual(alone.mock.calls);
  });

  it('leaves sensible and confirmed moves alone, and stops when it takes too long', async () => {
    const score = scoring({});
    const judging = { whiteShare, search: vi.fn(), score };
    await lookAgain(gameOf(OPENING, -10), { ...judging, known: 0 });
    await lookAgain(gameOf(LOST, -10), { ...judging, known: 5 });
    await lookAgain(gameOf(LOST, -10), { ...judging, known: 0, isLate: () => true });
    expect(score).not.toHaveBeenCalled();
  });
});
