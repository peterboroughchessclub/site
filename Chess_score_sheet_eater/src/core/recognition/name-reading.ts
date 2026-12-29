/**
 * The parts of reading a handwritten name that need no neural network: preparing the
 * picture, turning text into the model's word pieces and back, and choosing a name.
 *
 * A name cannot be checked against rules, as a move can. But people mostly play the same
 * opponents, so names from earlier games are compared with the ink first.
 */
import type { GrayImage } from '../scoresheet/image';

/** The model sees every picture as a square of this size. */
export const NAME_SIZE = 384;

/** The pieces the model writes with, such as "▁Al" and "ex", and how common each is. */
export interface Vocabulary {
  readonly pieces: readonly string[];
  /** Log-probabilities. */
  readonly scores: readonly number[];
}

/** SentencePiece writes a space as this. */
const SPACE = '\u2581';
const LONGEST_PIECE = 16;

/** With less difference than this between the darkest parts and the paper, nothing is written. */
const FAINTEST = 40;
/** Darker than this counts as ink, after cleaning. */
const INK = 120;

/**
 * Leaves only the writing, in black on white, from a pencil as from a pen. Null if there is
 * none.
 */
export function cleanName(image: GrayImage): GrayImage | null {
  const strong = strengthen(image);
  return strong && withoutStrays(withoutRules(strong));
}

/** Makes paper and faint patterns white, and the writing dark. */
function strengthen({ width, height, data }: GrayImage): GrayImage | null {
  const sorted = Uint8Array.from(data).sort();
  const at = (share: number) => sorted[Math.floor((sorted.length - 1) * share)] ?? 255;
  const paper = Math.max(1, at(0.85));
  const ink = Math.min(at(0.02), paper - 1);
  if (paper - ink < FAINTEST) return null;
  // What is less than half as dark as the ink is not writing.
  const range = (paper - ink) * 0.55;
  return { width, height, data: Uint8Array.from(data, (value) => Math.max(0, Math.min(255, ((value - ink) / range) * 255))) };
}

/** Removes printed lines: much longer straight runs than handwriting has. */
function withoutRules({ width, height, data }: GrayImage): GrayImage {
  const cleaned = Uint8Array.from(data);
  for (let y = 0; y < height; y++) {
    let start = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && (data[y * width + x] ?? 255) < INK) continue;
      if (x - start > width / 4) cleaned.fill(255, y * width + start, y * width + x);
      start = x + 1;
    }
  }
  return { width, height, data: cleaned };
}

/** Removes specks, and the ends of letters that belong to the line above or below. */
function withoutStrays({ width, height, data }: GrayImage): GrayImage {
  const cleaned = Uint8Array.from(data);
  const seen = new Uint8Array(data.length);
  for (let first = 0; first < data.length; first++) {
    if (seen[first] || (data[first] ?? 255) >= INK) continue;
    seen[first] = 1;
    const shape = [first];
    let [top, bottom] = [height, 0];
    // The list grows while it is being read, until the whole shape has been found.
    for (const at of shape) {
      const [x, y] = [at % width, Math.floor(at / width)];
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (seen[next] || (data[next] ?? 255) >= INK) continue;
          seen[next] = 1;
          shape.push(next);
        }
      }
    }
    const isCutOff = (top === 0 || bottom === height - 1) && bottom - top < height * 0.3;
    if (isCutOff || shape.length < 25) for (const at of shape) cleaned[at] = 255;
  }
  return { width, height, data: cleaned };
}

/** Cuts away the empty space around the writing. Null if there is no writing. */
export function trimName({ width, height, data }: GrayImage): GrayImage | null {
  const rows = new Uint32Array(height);
  const columns = new Uint32Array(width);
  data.forEach((value, index) => {
    if (value >= INK) return;
    const y = Math.floor(index / width);
    const x = index % width;
    rows[y] = (rows[y] ?? 0) + 1;
    columns[x] = (columns[x] ?? 0) + 1;
  });
  const isUsed = (count: number) => count > 2;
  const top = Math.max(0, rows.findIndex(isUsed) - 8);
  const bottom = Math.min(height, rows.findLastIndex(isUsed) + 9);
  const left = Math.max(0, columns.findIndex(isUsed) - 10);
  const right = Math.min(width, columns.findLastIndex(isUsed) + 11);
  // A dot or a speck is no name.
  if (!rows.some(isUsed) || !columns.some(isUsed) || right - left < 40 || bottom - top < 30) return null;
  const cut = new Uint8Array((right - left) * (bottom - top));
  for (let y = top; y < bottom; y++) {
    cut.set(data.subarray(y * width + left, y * width + right), (y - top) * (right - left));
  }
  return { width: right - left, height: bottom - top, data: cut };
}

/** The model's input: a square, in three equal colours, with values from -1 to 1. */
export function nameInput({ width, height, data }: GrayImage): Float32Array {
  const pixels = NAME_SIZE * NAME_SIZE;
  const input = new Float32Array(3 * pixels);
  const pixel = (x: number, y: number) =>
    data[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))] ?? 255;
  for (let y = 0; y < NAME_SIZE; y++) {
    const from = ((y + 0.5) * height) / NAME_SIZE - 0.5;
    const top = Math.floor(from);
    for (let x = 0; x < NAME_SIZE; x++) {
      const across = ((x + 0.5) * width) / NAME_SIZE - 0.5;
      const left = Math.floor(across);
      const blend = (row: number) =>
        pixel(left, row) * (1 - across + left) + pixel(left + 1, row) * (across - left);
      const value = blend(top) * (1 - from + top) + blend(top + 1) * (from - top);
      input[y * NAME_SIZE + x] = value / 127.5 - 1;
    }
  }
  input.copyWithin(pixels, 0, pixels);
  input.copyWithin(2 * pixels, 0, pixels);
  return input;
}

/** Splits text into the likeliest pieces. Characters the model does not know are left out. */
export function toPieces(text: string, ids: ReadonlyMap<string, number>, { scores }: Vocabulary): number[] {
  const marked = SPACE + [...text].filter((char) => char === ' ' || ids.has(char)).join('').trim().replaceAll(' ', SPACE);
  const best: { score: number; ids: number[] }[] = [{ score: 0, ids: [] }];
  for (let end = 1; end <= marked.length; end++) {
    let top = { score: -Infinity, ids: [] as number[] };
    for (let start = Math.max(0, end - LONGEST_PIECE); start < end; start++) {
      const id = ids.get(marked.slice(start, end));
      const before = best[start];
      if (id === undefined || !before) continue;
      const score = before.score + (scores[id] ?? -20);
      if (score > top.score) top = { score, ids: [...before.ids, id] };
    }
    best.push(top);
  }
  return best.at(-1)?.ids ?? [];
}

export function fromPieces(ids: readonly number[], { pieces }: Vocabulary): string {
  return ids.map((id) => pieces[id] ?? '').join('').replaceAll(SPACE, ' ').trim();
}

/** The model learnt from sentences, so it likes to end with a full stop or a quotation mark. */
export function tidyName(text: string): string {
  const name = text
    .replace(/[^\p{L}\p{M}'’. -]/gu, ' ')
    .replace(/\s+([.'’-])/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.'’-]+|[\s.'’-]+$/g, '');
  // PLAYERS OFTEN WRITE IN CAPITALS, and the model often answers in small letters.
  const isPlain = name === name.toUpperCase() || name === name.toLowerCase();
  return isPlain ? name.toLowerCase().replace(/(^|[\s.'’-])\p{L}/gu, (start) => start.toUpperCase()) : name;
}

export interface NameReading {
  /** What the model reads by itself, with its log-probability, once for each way of cutting. */
  readonly free: readonly { readonly text: string; readonly score: number }[];
  /** How well names from earlier games fit the ink, as log-probabilities. */
  readonly known: readonly { readonly name: string; readonly score: number }[];
}

/**
 * On real sheets the right name scored above this in 13 of 16 cases, and a wrong one never.
 * See measure/names.measure.ts.
 */
const FITS = -15;
/** It must also be this much better than any other. */
const LEAD = 3;
/** The model's own reading is only worth showing if it is at least this likely. */
const LIKELY = Math.log(0.3);

/** The best guess, or null if there is none good enough to show. */
export function chooseName({ free, known }: NameReading): string | null {
  const [best, second] = [...known].sort((a, b) => b.score - a.score);
  if (best && best.score >= FITS && best.score - (second?.score ?? -Infinity) >= LEAD) return best.name;
  const [likeliest] = [...free].sort((a, b) => b.score - a.score);
  if (!likeliest || likeliest.score < LIKELY) return null;
  const name = tidyName(likeliest.text);
  return name.length > 1 ? name : null;
}
