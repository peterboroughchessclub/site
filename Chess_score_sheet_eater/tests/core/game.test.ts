import { describe, expect, it } from 'vitest';
import {
  applyMove,
  createGame,
  fenAtPly,
  legalTargets,
  moveRows,
  positionStatus,
  withMoveAt,
  type Game,
} from '../../src/core/chess/game';

function playAt(game: Game, ply: number, san: string): Game {
  const move = applyMove(fenAtPly(game, ply), san);
  if (!move) throw new Error(`Illegal test move: ${san}`);
  return withMoveAt(game, ply, move);
}

function play(...sans: string[]): Game {
  return sans.reduce((game, san) => playAt(game, game.moves.length, san), createGame());
}

const PROMOTION_FEN = '7k/P7/8/8/8/8/8/K7 w - - 0 1';

describe('legalTargets', () => {
  it('lists where a piece can go and flags captures', () => {
    const { startFen } = createGame();
    expect(legalTargets(startFen, 'g1').map((t) => t.to).sort()).toEqual(['f3', 'h3']);

    const game = play('e4', 'd5');
    const capture = legalTargets(fenAtPly(game, 2), 'e4').find((t) => t.to === 'd5');
    expect(capture?.isCapture).toBe(true);
  });

  it('is empty for the side that is not to move', () => {
    expect(legalTargets(createGame().startFen, 'e7')).toEqual([]);
  });

  it('merges the four promotion choices into one target', () => {
    expect(legalTargets(PROMOTION_FEN, 'a7')).toEqual([
      { to: 'a8', isCapture: false, isPromotion: true },
    ]);
  });
});

describe('applyMove', () => {
  it('returns null for illegal moves instead of throwing', () => {
    expect(applyMove(createGame().startFen, { from: 'e2', to: 'e5' })).toBeNull();
    expect(applyMove(createGame().startFen, 'Qh5')).toBeNull();
  });

  it('promotes to the chosen piece', () => {
    expect(applyMove(PROMOTION_FEN, { from: 'a7', to: 'a8', promotion: 'n' })?.san).toBe('a8=N');
  });
});

describe('withMoveAt', () => {
  it('replaces later moves and leaves the original game untouched', () => {
    const original = play('e4', 'e5', 'Nf3');
    const changed = playAt(original, 1, 'c5');

    expect(changed.moves.map((m) => m.san)).toEqual(['e4', 'c5']);
    expect(original.moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('records the result when the game ends', () => {
    expect(play('f3', 'e5', 'g4', 'Qh4#').result).toBe('0-1');
    expect(play('e4', 'e5').result).toBe('*');
  });
});

describe('positionStatus', () => {
  it('recognises check, checkmate and stalemate', () => {
    const mated = play('f3', 'e5', 'g4', 'Qh4#');
    expect(positionStatus(fenAtPly(mated, 4))).toEqual({ kind: 'checkmate', winner: 'b' });

    const checked = play('e4', 'f5', 'Qh5+');
    expect(positionStatus(fenAtPly(checked, 3))).toEqual({
      kind: 'playing',
      turn: 'b',
      inCheck: true,
    });

    expect(positionStatus('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).toEqual({
      kind: 'draw',
      reason: 'stalemate',
    });
  });
});

describe('moveRows', () => {
  it('pairs moves and leaves the last cell open', () => {
    expect(moveRows(play('e4', 'e5', 'Nf3'))).toEqual([
      { number: 1, white: { ply: 1, san: 'e4' }, black: { ply: 2, san: 'e5' } },
      { number: 2, white: { ply: 3, san: 'Nf3' }, black: null },
    ]);
  });

  it('handles a game that begins with Black to move', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 12';
    const base: Game = { ...createGame(), startFen };
    const game = playAt(playAt(base, 0, 'e5'), 1, 'Nf3');

    expect(moveRows(game)).toEqual([
      { number: 12, white: null, black: { ply: 1, san: 'e5' } },
      { number: 13, white: { ply: 2, san: 'Nf3' }, black: null },
    ]);
  });
});
