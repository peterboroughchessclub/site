/**
 * Runs TrOCR, a general model for handwriting (see training/README.md). It has two parts:
 * the encoder looks at the picture once, and the decoder then writes one piece at a time,
 * each time looking at the picture and at what it has written so far.
 *
 * This file does not know that it runs in a worker, so tests can call it from Node.
 */
import * as ort from 'onnxruntime-web/wasm';
import {
  cleanName,
  fromPieces,
  NAME_SIZE,
  nameInput,
  toPieces,
  trimName,
  type NameReading,
  type Vocabulary,
} from '../../core/recognition/name-reading';
import type { GrayImage } from '../../core/scoresheet/image';

/** Both starts and ends a text. */
const EDGE = 2;
const PADDING = 1;
const LONGEST = 14;
/** Names compared at once. More need more memory. */
const BATCH = 16;

export interface NameFiles {
  readonly encoder: Uint8Array;
  readonly decoder: Uint8Array;
  readonly vocabulary: Vocabulary;
}

export class NameModel {
  private readonly ids: ReadonlyMap<string, number>;

  private constructor(
    private readonly encoder: ort.InferenceSession,
    private readonly decoder: ort.InferenceSession,
    private readonly vocabulary: Vocabulary,
  ) {
    this.ids = new Map(vocabulary.pieces.map((piece, id) => [piece, id]));
  }

  static async load({ encoder, decoder, vocabulary }: NameFiles): Promise<NameModel> {
    return new NameModel(
      await ort.InferenceSession.create(encoder),
      await ort.InferenceSession.create(decoder),
      vocabulary,
    );
  }

  /** @param names from earlier games. Null if nothing is written in the picture. */
  async read(image: GrayImage, names: readonly string[]): Promise<NameReading | null> {
    const clean = cleanName(image);
    const trimmed = clean && trimName(clean);
    if (!trimmed) return null;
    // Neither way of cutting is always the better one.
    const close = await this.look(trimmed);
    const wide = await this.look(clean);
    return {
      free: [await this.write(close), await this.write(wide)],
      known: await this.compare(close, names),
    };
  }

  private async look(image: GrayImage): Promise<ort.Tensor> {
    const input = new ort.Tensor('float32', nameInput(image), [1, 3, NAME_SIZE, NAME_SIZE]);
    const output = Object.values(await this.encoder.run({ pixel_values: input }))[0];
    if (!output) throw new Error('The name model gave no answer');
    return output;
  }

  private async write(seen: ort.Tensor): Promise<{ text: string; score: number }> {
    const text: number[] = [];
    let score = 0;
    while (text.length < LONGEST) {
      const next = await this.next([[EDGE, ...text]], seen);
      const chances = next(0, text.length);
      let best = 0;
      chances.forEach((chance, id) => {
        if (chance > (chances[best] ?? -Infinity)) best = id;
      });
      score += chances[best] ?? 0;
      if (best === EDGE) break;
      text.push(best);
    }
    return { text: fromPieces(text, this.vocabulary), score };
  }

  private async compare(seen: ort.Tensor, names: readonly string[]) {
    const compared: { name: string; score: number }[] = [];
    for (let start = 0; start < names.length; start += BATCH) {
      const batch = names.slice(start, start + BATCH);
      const texts = batch.map((name) => toPieces(name, this.ids, this.vocabulary));
      const next = await this.next(texts.map((text) => [EDGE, ...text]), seen);
      batch.forEach((name, row) => {
        const text = [...(texts[row] ?? []), EDGE];
        const score = text.reduce((sum, id, position) => sum + (next(row, position)[id] ?? 0), 0);
        compared.push({ name, score });
      });
    }
    return compared;
  }

  /** The log-probability of every piece, after each position of each text. */
  private async next(texts: readonly (readonly number[])[], seen: ort.Tensor) {
    const length = Math.max(...texts.map((text) => text.length));
    // What comes after a position does not influence it, so padding is harmless.
    const ids = BigInt64Array.from(
      texts.flatMap((text) => Array.from({ length }, (_, i) => BigInt(text[i] ?? PADDING))),
    );
    const own = seen.data as Float32Array;
    const repeated = new Float32Array(own.length * texts.length);
    texts.forEach((_, row) => repeated.set(own, row * own.length));
    const { logits } = await this.decoder.run(
      {
        input_ids: new ort.Tensor('int64', ids, [texts.length, length]),
        encoder_hidden_states: new ort.Tensor('float32', repeated, [texts.length, ...seen.dims.slice(1)]),
      },
      ['logits'],
    );
    if (!(logits?.data instanceof Float32Array)) throw new Error('The name model gave no answer');
    const { data } = logits;
    const size = data.length / (texts.length * length);
    return (row: number, position: number): Float32Array => {
      const start = (row * length + position) * size;
      const values = data.slice(start, start + size);
      const top = values.reduce((a, b) => Math.max(a, b), -Infinity);
      const total = Math.log(values.reduce((sum, value) => sum + Math.exp(value - top), 0));
      return values.map((value) => value - top - total);
    };
  }
}
