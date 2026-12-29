import { describe, expect, it } from 'vitest';
import {
  chooseName,
  cleanName,
  fromPieces,
  nameInput,
  NAME_SIZE,
  tidyName,
  toPieces,
  trimName,
} from '../../src/core/recognition/name-reading';
import { findNames, HEADER, HEADERS } from '../../src/core/scoresheet/headers';
import type { GrayImage } from '../../src/core/scoresheet/image';

function picture(width: number, height: number, paint: (x: number, y: number) => number): GrayImage {
  return { width, height, data: Uint8Array.from({ length: width * height }, (_, i) => paint(i % width, Math.floor(i / width))) };
}

describe('preparing a name', () => {
  // Letters are blocks here: 30 wide, from row 40 to row 90.
  const isLetter = (x: number, y: number) => x >= 60 && x < 160 && x % 40 < 25 && y >= 40 && y < 90;

  it('finds nothing on empty paper, even if it is uneven', () => {
    expect(cleanName(picture(400, 130, (x, y) => 240 + ((x * 7 + y * 13) % 15)))).toBeNull();
  });

  it('keeps faint writing, and drops a pattern, a printed line and what hangs in from above', () => {
    const image = picture(400, 130, (x, y) => {
      if (isLetter(x, y)) return 120;
      if (y >= 95 && y < 99) return 100;
      if (x > 200 && x < 210 && y < 15) return 110;
      return (x + y) % 9 === 0 ? 215 : 250;
    });
    const clean = cleanName(image);
    const trimmed = clean && trimName(clean);
    // The letters, with a small margin.
    expect(trimmed?.width).toBeLessThan(130);
    expect(trimmed?.height).toBeLessThan(75);
    expect(trimmed?.width).toBeGreaterThan(90);
  });

  it('fills the square the model expects, with values from -1 to 1', () => {
    const input = nameInput(picture(200, 50, (x) => (x < 100 ? 0 : 255)));
    expect(input).toHaveLength(3 * NAME_SIZE * NAME_SIZE);
    expect(input[0]).toBe(-1);
    expect(input[NAME_SIZE - 1]).toBe(1);
    expect(input.at(-1)).toBe(1);
  });
});

describe('word pieces', () => {
  const vocabulary = { pieces: ['<s>', '▁', '▁Al', 'ex', 'e', 'x', 'A', 'l', '▁S', 'S'], scores: [0, -3, -5, -6, -4, -4, -5, -5, -4, -5] };
  const ids = new Map(vocabulary.pieces.map((piece, id) => [piece, id]));

  it('splits a name into the likeliest pieces, and joins them again', () => {
    const pieces = toPieces('Alex S', ids, vocabulary);
    expect(pieces).toEqual([2, 3, 8]);
    expect(fromPieces(pieces, vocabulary)).toBe('Alex S');
  });
});

describe('choosing a name', () => {
  it('tidies what the model adds or leaves out', () => {
    expect(tidyName('Marcus T. "')).toBe('Marcus T');
    expect(tidyName('FABIAN K .')).toBe('Fabian K');
    expect(tidyName("o'neill")).toBe("O'Neill");
    expect(tidyName('McDonald')).toBe('McDonald');
    expect(tidyName('___ 12')).toBe('');
  });

  it('prefers a name from an earlier game, if it clearly fits the ink', () => {
    const free = [{ text: 'Finn', score: -0.5 }];
    expect(chooseName({ free, known: [{ name: 'Oscar', score: -24 }, { name: 'Henry', score: -7 }] })).toBe('Henry');
    expect(chooseName({ free, known: [{ name: 'Oscar', score: -24 }] })).toBe('Finn');
    // Two that fit equally well prove nothing.
    expect(chooseName({ free, known: [{ name: 'Nora', score: -8 }, { name: 'Noura', score: -7 }] })).toBe('Finn');
  });

  it('would rather say nothing than guess wildly', () => {
    expect(chooseName({ free: [{ text: 'growth', score: -4 }], known: [] })).toBeNull();
    expect(chooseName({ free: [{ text: '" .', score: -0.1 }], known: [] })).toBeNull();
  });
});

describe('finding the names on a form', () => {
  const blank = () => picture(HEADER.width, HEADER.height, (x, y) => 235 + ((x * 5 + y * 3) % 11));

  it('recognises each header, also when it has moved a little', () => {
    for (const { label, picture: print, white, black } of HEADERS) {
      const image = blank();
      const [dx, dy] = [-6, -4];
      for (let y = 0; y < print.height; y++) {
        for (let x = 0; x < print.width; x++) {
          image.data[(label.y + dy + y) * image.width + label.x + dx + x] = print.data[y * print.width + x] ?? 0;
        }
      }
      expect(findNames(image)).toEqual({
        white: { ...white, x: white.x + dx, y: white.y + dy },
        black: { ...black, x: black.x + dx, y: black.y + dy },
      });
    }
  });

  it('says so when the header is another one', () => {
    expect(findNames(blank())).toBeNull();
  });
});
