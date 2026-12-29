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
  // A search asks about the same spellings again and again.
  const known = new Map<string, number>();
  return {
    unrelated,
    logLikelihood(spelling) {
      let score = known.get(spelling);
      if (score === undefined) {
        const read = spellingChance(chances, spelling) ** TRUST;
        score = Math.log((1 - GARBLED) * read + GARBLED * Math.exp(unrelated));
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

/**
 * The CTC "forward" sum. The spelling is laid out with a blank before, between and after
 * its characters. `ways[i]` is the chance of all paths that have come as far as place i,
 * and each position lets a path stay, step on, or skip a blank between two different
 * characters.
 */
export function spellingChance(chances: Float64Array, spelling: string): number {
  const places = [0];
  for (const char of spelling) {
    const found = ALPHABET.indexOf(char);
    // Such as the `t` of `Kt`, which the model has never seen.
    if (found < 0) return 0;
    places.push(found + 1, 0);
  }
  let ways = new Float64Array(places.length);
  ways[0] = 1;
  for (let position = 0; position < POSITIONS; position++) {
    const next = new Float64Array(places.length);
    places.forEach((place, i) => {
      let from = (ways[i] ?? 0) + (position > 0 || i === 1 ? (ways[i - 1] ?? 0) : 0);
      if (position > 0 && place !== 0 && place !== places[i - 2]) from += ways[i - 2] ?? 0;
      next[i] = from * (chances[position * CLASSES + place] ?? 0);
    });
    ways = next;
  }
  return (ways.at(-1) ?? 0) + (ways.at(-2) ?? 0);
}
