/** The app's own handwriting model, run in Node by the same runtime as in the browser. */
import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { CLASSES, INK_HEIGHT, INK_WIDTH, POSITIONS, prepareInk } from '../src/core/recognition/ink-reading';
import type { GrayImage } from '../src/core/scoresheet/image';

const MODEL = process.env['MODEL'] ?? 'public/reader/reader.onnx';

/** The model's scores for each cell, in the same order. */
export async function readWithModel(cells: readonly GrayImage[]): Promise<Float32Array[]> {
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(MODEL)));
  const scores: Float32Array[] = [];
  for (const cell of cells) {
    const ink = new ort.Tensor('float32', prepareInk(cell), [1, 1, INK_HEIGHT, INK_WIDTH]);
    const output = await session.run({ ink });
    const data = output['scores']?.data;
    if (!(data instanceof Float32Array) || data.length !== POSITIONS * CLASSES) {
      throw new Error(`${MODEL} is not the expected model`);
    }
    scores.push(data.slice());
  }
  await session.release();
  return scores;
}
