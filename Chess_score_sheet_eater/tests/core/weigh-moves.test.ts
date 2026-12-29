import { describe, expect, it, vi } from 'vitest';
import { gameFromMoves } from '../../src/core/chess/game';
import type { ReconstructedMove, Reconstruction } from '../../src/core/reconstruction/reconstruct';
import { weighMoves } from '../../src/core/reconstruction/weigh-moves';

const move = (san: string, probability = 1, rival?: string): ReconstructedMove => ({
  san,
  cells: [0],
  probability,
  alternatives: rival ? [{ san: rival, probability: 1 - probability }] : [],
  matchesInk: true,
});
const gameOf = (moves: ReconstructedMove[], score = 0): Reconstruction => ({
  moves,
  unused: [],
  score,
  conflict: 0,
});
const sans = ({ moves }: Reconstruction) => moves.map(({ san }) => san).join(' ');
const after = (...played: string[]) => gameFromMoves(played).moves.at(-1)?.fenAfter;

/** After 1. e4 e5 the queen may be given away on h5 to g6, or not. */
const OPENING = [move('e4'), move('e5'), move('Qh5'), move('Nc6')];
const BLUNDER = after('e4', 'e5', 'Qh5', 'Nc6', 'Qg6');
const judge = (fen: string) => Promise.resolve(fen === BLUNDER ? 0.05 : 0.5);
const never = () => Promise.reject(new Error('nothing to search'));

describe('weighMoves', () => {
  it('prefers the sensible one of two moves that fit about equally well', async () => {
    const found = gameOf([...OPENING, move('Qg6', 0.55, 'Qg5')]);
    const search = vi.fn(() => Promise.resolve(gameOf([...OPENING, move('Qg5')])));
    const weighed = await weighMoves(found, { known: 0, whiteShare: judge, search });
    expect(search).toHaveBeenCalledWith(['e4', 'e5', 'Qh5', 'Nc6', 'Qg5']);
    expect(weighed.moves[4]).toMatchObject({ san: 'Qg5', alternatives: [{ san: 'Qg6' }] });
    // It was not confirmed by anyone, so it stays a question.
    expect(weighed.moves[4]?.probability).toBeGreaterThan(0.6);
    expect(weighed.moves[4]?.probability).toBeLessThan(0.9);
  });

  it('believes in a blunder when the handwriting is clear', async () => {
    const whiteShare = vi.fn(judge);
    const found = gameOf([...OPENING, move('Qg6', 0.95, 'Qg5')]);
    expect(await weighMoves(found, { known: 0, whiteShare, search: never })).toEqual(found);
    expect(whiteShare).not.toHaveBeenCalled();
  });

  it('keeps the blunder if the rest of the sheet only makes sense after it', async () => {
    const found = gameOf([...OPENING, move('Qg6', 0.55, 'Qg5'), move('hxg6')]);
    const search = () => Promise.resolve(gameOf([...OPENING, move('Qg5'), move('h6')], -4));
    expect(sans(await weighMoves(found, { known: 0, whiteShare: judge, search }))).toBe(sans(found));
  });

  it('sees a loss from the side of whoever moves, and values mate', async () => {
    const mate = ['f3', 'e5', 'g4'].map((san) => move(san));
    const found = gameOf([...mate, move('Qf6', 0.55, 'Qh4#')]);
    const search = () => Promise.resolve(gameOf([...mate, move('Qh4#')]));
    // White is better, so what Black chooses otherwise is worth little.
    const whiteShare = () => Promise.resolve(0.8);
    expect(sans(await weighMoves(found, { known: 0, whiteShare, search }))).toBe('f3 e5 g4 Qh4#');
  });

  it('leaves confirmed moves alone, and those the rest of the game has settled', async () => {
    const confirmed = gameOf([...OPENING, move('Qg6', 0.55, 'Qg5')]);
    expect(await weighMoves(confirmed, { known: 5, whiteShare: judge, search: never })).toEqual(confirmed);
    const overruled = gameOf([...OPENING, move('Qg6', 0.2, 'Qg5')]);
    expect(await weighMoves(overruled, { known: 0, whiteShare: judge, search: never })).toEqual(overruled);
  });
});
