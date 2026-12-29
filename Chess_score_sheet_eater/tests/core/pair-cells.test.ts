import { describe, expect, it } from 'vitest';
import { pairCells, pairInOrder } from '../../src/core/reconstruction/pair-cells';

const pairs = (first: string, second: string) => {
  const cells = (text: string) => text.split(' ').map((word) => (word === '?' ? null : word));
  return pairCells(cells(first), cells(second));
};

describe('pairCells', () => {
  it('keeps to the numbers of the cells, even where the sheets disagree', () => {
    expect(pairs('e4 e5 Nf3 Nc6', 'e4 c5 ? Nc6')).toEqual(pairInOrder(4, 4));
  });

  it('finds the place where one player left out a move', () => {
    expect(pairs('e4 e5 Nf3 Nc6 Bb5 a6 Ba4', 'e4 e5 Nf3 Bb5 a6 Ba4')).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, null],
      [4, 3],
      [5, 4],
      [6, 5],
    ]);
  });

  it('is not misled by a single move that happens to match', () => {
    expect(pairs('e4 e5 Nf3 Nc6', 'e4 Nf3 d4 d5')).toEqual(pairInOrder(4, 4));
  });

  it('goes on with one sheet after the other has stopped', () => {
    expect(pairs('e4 e5', 'e4 e5 Nf3 Nc6')).toEqual(pairInOrder(2, 4));
  });
});
