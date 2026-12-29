import { describe, expect, it } from 'vitest';
import type { Game } from '../../src/core/chess/game';
import { exportPgn, importPgn } from '../../src/core/chess/pgn';
import { SAMPLE_GAMES } from '../../src/core/chess/sample-games';

function importOk(pgn: string): { game: Game; warnings: readonly string[] } {
  const result = importPgn(pgn);
  if (!result.ok) throw new Error(result.error);
  return result;
}

const sans = (game: Game) => game.moves.map((move) => move.san);

describe('importPgn', () => {
  it('reads tags, moves and the result', () => {
    const { game, warnings } = importOk(
      '[White "Ann"]\n[Black "Bo"]\n[Result "0-1"]\n\n1. e4 e5 2. Nf3 0-1',
    );
    expect(game.tags).toMatchObject({ White: 'Ann', Black: 'Bo' });
    expect(sans(game)).toEqual(['e4', 'e5', 'Nf3']);
    expect(game.result).toBe('0-1');
    expect(warnings).toEqual([]);
  });

  it('accepts bare moves, Windows line endings and a byte order mark', () => {
    expect(sans(importOk('1. d4 d5 2. c4').game)).toEqual(['d4', 'd5', 'c4']);
    expect(sans(importOk('\uFEFF[White "A"]\r\n\r\n1. d4 d5\r\n2. c4 *').game)).toHaveLength(3);
  });

  it.each([
    ['empty text', '   '],
    ['an illegal move', '1. e4 e5 2. Ke4'],
    ['text that is not PGN', 'hello there'],
  ])('reports an error for %s', (_name, text) => {
    const result = importPgn(text);
    expect(result.ok).toBe(false);
  });

  it('imports the first of several games and says so', () => {
    const { game, warnings } = importOk(
      '[White "A"]\n\n1. e4 e5 1-0\n\n[White "B"]\n\n1. d4 d5 0-1',
    );
    expect(game.tags['White']).toBe('A');
    expect(sans(game)).toEqual(['e4', 'e5']);
    expect(warnings).toHaveLength(1);
  });

  it('warns that variations are dropped, but not because of brackets in a comment', () => {
    const withVariation = importOk('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *');
    expect(sans(withVariation.game)).toEqual(['e4', 'e5', 'Nf3']);
    expect(withVariation.warnings).toHaveLength(1);

    expect(importOk('1. e4 {best (by test)} e5 *').warnings).toEqual([]);
  });
});

describe('round trip', () => {
  it.each(SAMPLE_GAMES)('$name survives export and import', ({ pgn }) => {
    const { game } = importOk(pgn);
    expect(game.moves.at(-1)?.san).toMatch(/#$/);
    expect(importOk(exportPgn(game)).game).toEqual(game);
  });

  it('keeps comments', () => {
    const { game } = importOk('{Round one} 1. e4 {A good start} e5 *');
    expect(game.startComment).toBe('Round one');
    expect(game.moves[0]?.comment).toBe('A good start');
    expect(importOk(exportPgn(game)).game).toEqual(game);
  });

  it('keeps a custom starting position', () => {
    const fen = '7k/P7/8/8/8/8/8/K7 w - - 0 1';
    const { game } = importOk(`[SetUp "1"]\n[FEN "${fen}"]\n\n1. a8=Q+ *`);
    expect(game.startFen).toBe(fen);
    expect(importOk(exportPgn(game)).game).toEqual(game);
  });
});
