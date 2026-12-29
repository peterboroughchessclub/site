import { describe, expect, it } from 'vitest';
import { findMistakes, readRecords, type SheetRecord } from '../../measure/record';

const sheet = (use: SheetRecord['use'], writer: string | null = null): SheetRecord => ({
  use,
  writer,
  form: 'three-by-20',
  verified: null,
  permission: null,
});

describe('the record of sheets', () => {
  it('has every sheet in the folder, each for one use', () => {
    expect(() => readRecords()).not.toThrow();
  });

  it('never has one writer both to train and to test', () => {
    expect(findMistakes({ 1: sheet('test', 'A'), 2: sheet('train', 'A') }, null)).toHaveLength(1);
    expect(findMistakes({ 1: sheet('test', 'A'), 2: sheet('train', 'B'), 3: sheet('none', 'A') }, null)).toEqual([]);
  });

  it('notices files that do not fit it', () => {
    const files = ['sheet-1.pgm', 'sheet-1.pgn', 'sheet-2.pgm'];
    expect(findMistakes({ 1: sheet('train') }, files)).toHaveLength(2);
  });
});
