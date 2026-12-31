/** Runs the handwriting model with ONNX Runtime Web, on its own thread. */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { messageOf } from '../core/message-of';
import { CLASSES, INK_HEIGHT, INK_WIDTH, POSITIONS, prepareInk } from '../core/recognition/ink-reading';
import type { ReadReply, ReadRequest } from '../services/recognition/messages';

/** Several cells at once are faster, but each batch must be short enough to show progress. */
const BATCH = 8;

const reply = (message: ReadReply) => self.postMessage(message);

// Without a path the runtime guesses where its WebAssembly file is, which fails once built.
ort.env.wasm.wasmPaths = { wasm: wasmUrl };
// More threads need special headers from the web server (cross-origin isolation).
ort.env.wasm.numThreads = 1;

self.onmessage = async ({ data: { modelUrl, cells } }: MessageEvent<ReadRequest>) => {
  try {
    const session = await ort.InferenceSession.create(modelUrl);
    const scores: Float32Array[] = [];
    for (let start = 0; start < cells.length; start += BATCH) {
      const batch = cells.slice(start, start + BATCH);
      const ink = new Float32Array(batch.length * INK_WIDTH * INK_HEIGHT);
      batch.forEach((cell, index) => ink.set(prepareInk(cell), index * INK_WIDTH * INK_HEIGHT));
      const input = new ort.Tensor('float32', ink, [batch.length, 1, INK_HEIGHT, INK_WIDTH]);
      const output = await session.run({ ink: input });
      const data = output['scores']?.data;
      const size = POSITIONS * CLASSES;
      if (!(data instanceof Float32Array) || data.length !== batch.length * size) {
        throw new Error('The handwriting model gave an unexpected answer');
      }
      batch.forEach((_, index) => scores.push(data.slice(index * size, (index + 1) * size)));
      reply({ type: 'progress', done: start + batch.length, total: cells.length });
    }
    reply({ type: 'read', scores });
  } catch (error) {
    console.error('Reading worker error:', error);
    reply({ type: 'failed', error: messageOf(error) });
  }
};
