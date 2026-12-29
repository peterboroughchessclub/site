import { describe, expect, it } from 'vitest';
import {
  formatLine,
  formatScore,
  forWhite,
  whiteShare,
} from '../../src/core/engine/evaluation';
import { parseUciLine } from '../../src/core/engine/uci';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// The lines below were recorded from the engine in public/engines.
describe('parseUciLine', () => {
  it('reads a search report', () => {
    expect(
      parseUciLine(
        'info depth 8 seldepth 13 multipv 2 score cp 21 nodes 6418 nps 168894 hashfull 2 time 38 pv d2d4 g8f6 c2c4',
      ),
    ).toEqual({
      type: 'info',
      depth: 8,
      rank: 2,
      score: { kind: 'cp', value: 21 },
      nodes: 6418,
      timeMs: 38,
      pv: ['d2d4', 'g8f6', 'c2c4'],
    });
  });

  it('reads mate scores', () => {
    expect(
      parseUciLine(
        'info depth 6 seldepth 2 multipv 1 score mate 1 nodes 120 nps 120000 hashfull 0 time 1 pv a1a8',
      ),
    ).toMatchObject({ score: { kind: 'mate', value: 1 } });
  });

  it('recognises the handshake and the end of a search', () => {
    expect(parseUciLine('uciok')).toEqual({ type: 'uciok' });
    expect(parseUciLine('readyok')).toEqual({ type: 'readyok' });
    expect(parseUciLine('bestmove e2e4 ponder e7e5')).toEqual({ type: 'bestmove' });
    expect(parseUciLine('bestmove (none)')).toEqual({ type: 'bestmove' });
  });

  it.each([
    '',
    'Stockfish 19 Lite WASM by the Stockfish developers (see AUTHORS file)',
    'option name Hash type spin default 16 min 1 max 33554432',
    'info string Network replica 1: Local memory.',
    'info depth 0 score mate 0',
    'info depth 21 seldepth 43 multipv 1 score cp 29 lowerbound nodes 800279 nps 399939 hashfull 310 time 2001 pv e2e4 e7e5',
  ])('ignores "%s"', (line) => {
    expect(parseUciLine(line)).toBeNull();
  });
});

describe('scores', () => {
  it('are shown from the side of White', () => {
    const blackToMove = START.replace(' w ', ' b ');
    expect(forWhite({ kind: 'cp', value: 50 }, START).value).toBe(50);
    expect(forWhite({ kind: 'cp', value: 50 }, blackToMove).value).toBe(-50);
    expect(forWhite({ kind: 'mate', value: 2 }, blackToMove).value).toBe(-2);
  });

  it.each([
    ['cp', 35, '+0.35'],
    ['cp', -120, '-1.20'],
    ['cp', 0, '0.00'],
    ['mate', 3, 'M3'],
    ['mate', -2, '-M2'],
  ] as const)('formats %s %i as %s', (kind, value, expected) => {
    expect(formatScore({ kind, value })).toBe(expected);
  });

  it('map to a share of the evaluation bar', () => {
    expect(whiteShare({ kind: 'cp', value: 0 })).toBe(0.5);
    expect(whiteShare({ kind: 'cp', value: 300 })).toBeCloseTo(0.75, 1);
    expect(whiteShare({ kind: 'mate', value: 4 })).toBe(1);
    expect(whiteShare({ kind: 'mate', value: -4 })).toBe(0);
  });
});

describe('formatLine', () => {
  it('numbers the moves from the position given', () => {
    expect(formatLine(START, ['e2e4', 'e7e5', 'g1f3'])).toBe('1. e4 e5 2. Nf3');
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(formatLine(afterE4, ['e7e5', 'g1f3'])).toBe('1... e5 2. Nf3');
  });

  it('handles castling and promotion', () => {
    expect(formatLine('4k3/P7/8/8/8/8/8/4K2R w K - 0 1', ['e1g1', 'e8d7', 'a7a8n'])).toBe(
      '1. O-O Kd7 2. a8=N',
    );
  });

  it('stops at a move that does not fit', () => {
    expect(formatLine(START, ['e2e4', 'e2e4'])).toBe('1. e4');
  });
});
