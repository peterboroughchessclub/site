/**
 * Lets the trained handwriting model score any spelling of a move.
 *
 * The model looks at a cell from left to right, and at each of 40 positions gives the
 * probability of every character, or of "blank". It was trained with CTC (connectionist
 * temporal classification), in which a word may be spread over the positions in any way:
 * `NNN--f-3` and `-N-ff--3` both mean Nf3. The probability of a spelling is the sum over
 * all those ways, and that is exactly the question a `CellReading` has to answer.
 */
import type { GrayImage } from '../scoresheet/image';
import type { CellReading } from './reading';

/** What the model was trained on. These must match training/model.py. */
export const INK_WIDTH = 160;
export const INK_HEIGHT = 48;
export const POSITIONS = 40;
/** Class 0 is "blank"; each character's class is its place here plus one. */
const ALPHABET = 'KQRBNPabcdefgh12345678xO-+#=';
export const CLASSES = ALPHABET.length + 1;

/** Pixels of a cell image that become one pixel of the model's input. */
const SCALE = { x: 2.6, y: 2.35 };

/** How often the model is completely wrong about a cell. */
const GARBLED = 0.03;
/** Below 1 because networks are surer of themselves than they should be. */
const TRUST = 0.7;
/** An unknown character is any of about twenty. */
const UNRELATED = 3;

/**
 * Scales a cell to the model's input: paper is 0 and the darkest ink is 1, for a pencil
 * as for a pen. `normalise` in training/model.py does the same to the training pictures.
 */
export function prepareInk(cell: GrayImage): Float32Array {
  const ink = new Float32Array(INK_WIDTH * INK_HEIGHT);
  for (let y = 0; y < INK_HEIGHT; y++) {
    const top = (y - INK_HEIGHT / 2) * SCALE.y + cell.height / 2;
    for (let x = 0; x < INK_WIDTH; x++) {
      const left = (x - INK_WIDTH / 2) * SCALE.x + cell.width / 2;
      ink[y * INK_WIDTH + x] = 1 - average(cell, left, top, left + SCALE.x, top + SCALE.y) / 255;
    }
  }
  const sorted = Float32Array.from(ink).sort();
  const strong = Math.max(0.15, sorted[Math.floor(ink.length * 0.98) - 1] ?? 1);
  return ink.map((value) => Math.min(1, value / strong));
}

/** The mean of the pixels in a rectangle. Outside the image is white paper. */
function average(image: GrayImage, x0: number, y0: number, x1: number, y1: number): number {
  let sum = 0;
  let area = 0;
  for (let y = Math.floor(y0); y < y1; y++) {
    const high = Math.min(y + 1, y1) - Math.max(y, y0);
    for (let x = Math.floor(x0); x < x1; x++) {
      const weight = high * (Math.min(x + 1, x1) - Math.max(x, x0));
      const inside = x >= 0 && y >= 0 && x < image.width && y < image.height;
      sum += weight * (inside ? (image.data[y * image.width + x] ?? 255) : 255);
      area += weight;
    }
  }
  return sum / area;
}

/** @param scores log-probabilities, one row of `CLASSES` for each position */
export function inkReading(scores: Float32Array): CellReading {
  if (scores.length !== POSITIONS * CLASSES) throw new RangeError('Not the output of this model');
  const chances = Float64Array.from(scores, (score) => Math.max(1e-7, Math.exp(score)));
  const unrelated = -UNRELATED * Math.max(1, mostLikelyText(scores).length);
  const chanceOf = spellingChances(chances);
  const garbled = GARBLED * Math.exp(unrelated);
  // A search asks about the same spellings again and again.
  const known = new Map<string, number>();
  return {
    unrelated,
    logLikelihood(spelling) {
      let score = known.get(spelling);
      if (score === undefined) {
        // The model has never seen brackets: Rc2(1) reads as Rc21. Letters in brackets gain nothing from this.
        const read = chanceOf(spelling.replace(/\((\d)\)$/, '$1')) ** TRUST;
        score = Math.log((1 - GARBLED) * read + garbled);
        known.set(spelling, score);
      }
      return score;
    },
  };
}

/** The likeliest character at each position, without repeats and blanks. */
export function mostLikelyText(scores: Float32Array): string {
  let text = '';
  let previous = 0;
  for (let position = 0; position < POSITIONS; position++) {
    const row = scores.subarray(position * CLASSES, (position + 1) * CLASSES);
    const best = row.indexOf(Math.max(...row));
    if (best !== previous && best !== 0) text += ALPHABET[best - 1] ?? '';
    previous = best;
  }
  return text;
}

/** The chance of all paths that spell a text and nothing more, after each position. */
interface Paths {
  /** For those that end in its last character. */
  readonly char: Float64Array;
  /** For those with a blank after it. */
  readonly blank: Float64Array;
}

const noPaths = (): Paths => ({ char: new Float64Array(POSITIONS), blank: new Float64Array(POSITIONS) });
/** Most spellings of a cell share their first two characters. Keeping longer ones would take much memory for little. */
const KEPT = 2;

/**
 * The CTC "forward" sum. At each position a path stays on its character or blank, or steps on, from one character
 * to the next with or without a blank between them. Two equal characters do need that blank.
 *
 * This is asked for thousands of spellings of the same cell, so what was worked out for their
 * beginnings is kept. That gives exactly the same numbers as starting afresh each time.
 *
 * @param chances one row of `CLASSES` for each position
 */
export function spellingChances(chances: Float64Array): (spelling: string) => number {
  const empty = noPaths();
  let still = 1;
  for (let position = 0; position < POSITIONS; position++) {
    still *= chances[position * CLASSES] ?? 0;
    empty.blank[position] = still;
  }
  const beginnings = new Map([['', empty]]);
  /** For longer texts, used in turn, because one is worked out from the other. */
  const spare = [noPaths(), noPaths()] as const;

  /** @param place of the new character in the alphabet, and that of the one before it */
  function addChar(before: Paths, isFirst: boolean, place: number, previous: number, after: Paths): void {
    let char = 0;
    let blank = 0;
    for (let position = 0; position < POSITIONS; position++) {
      const row = position * CLASSES;
      let from = isFirst && position === 0 ? 1 : 0;
      if (position > 0) {
        from = char + (before.blank[position - 1] as number);
        if (place !== previous) from += before.char[position - 1] as number;
      }
      const next = from * (chances[row + place + 1] as number);
      blank = (blank + char) * (chances[row] as number);
      char = next;
      after.char[position] = char;
      after.blank[position] = blank;
    }
  }

  return (spelling) => {
    let paths = empty;
    let previous = -1;
    for (let length = 1; length <= spelling.length; length++) {
      const place = ALPHABET.indexOf(spelling.charAt(length - 1));
      // Such as the `t` of `Kt`, which the model has never seen.
      if (place < 0) return 0;
      const beginning = length <= KEPT ? spelling.slice(0, length) : null;
      let next = beginning === null ? undefined : beginnings.get(beginning);
      if (!next) {
        next = beginning === null ? spare[length % 2 === 0 ? 0 : 1] : noPaths();
        addChar(paths, length === 1, place, previous, next);
        if (beginning !== null) beginnings.set(beginning, next);
      }
      paths = next;
      previous = place;
    }
    return (paths.blank[POSITIONS - 1] as number) + (paths.char[POSITIONS - 1] as number);
  };
}
