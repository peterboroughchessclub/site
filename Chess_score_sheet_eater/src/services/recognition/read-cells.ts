/**
 * Reads handwritten cells with the app's own model (see training/README.md). The model and
 * its runtime are files of this app, so nothing leaves the device.
 */
import type { GrayImage } from '../../core/scoresheet/image';
import { helpersFor } from '../cores';
import type { ReadReply, ReadRequest } from './messages';

interface ReadOptions {
  readonly signal: AbortSignal;
  readonly onProgress: (done: number, total: number) => void;
}

const FAILED = 'The handwriting reader could not be loaded. Check your connection and try again.';
const MOST_WORKERS = 3;
/** Each worker loads the model anew, so for fewer cells than this another one is no gain. */
const FEWEST_CELLS = 32;
/** The worker reads this many at once. Whole batches give exactly the same scores however the cells are shared out. */
const BATCH = 8;

/**
 * The model's scores for each cell, in the same order. Cancelling ends the workers.
 *
 * One worker cannot use several cores: threads that share memory need special headers from the web server, which GitHub
 * Pages does not send. So several workers read a part each.
 */
export async function readCells(
  cells: readonly GrayImage[],
  { signal, onProgress }: ReadOptions,
): Promise<readonly Float32Array[]> {
  const workers = Math.min(helpersFor(MOST_WORKERS), Math.max(1, Math.floor(cells.length / FEWEST_CELLS)));
  const size = Math.ceil(cells.length / workers / BATCH) * BATCH;
  const parts = Array.from({ length: workers }, (_, index) => cells.slice(index * size, (index + 1) * size));
  const done = parts.map(() => 0);
  // If one fails, the others are of no use.
  const failed = new AbortController();
  const either = AbortSignal.any([signal, failed.signal]);
  try {
    const read = await Promise.all(
      parts.map((part, index) =>
        readPart(part, either, (count) => {
          done[index] = count;
          onProgress(done.reduce((sum, own) => sum + own, 0), cells.length);
        }),
      ),
    );
    return read.flat();
  } catch (error) {
    failed.abort(error);
    throw error;
  }
}

function readPart(
  cells: readonly GrayImage[],
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<readonly Float32Array[]> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('../../workers/read.worker.ts', import.meta.url), {
      type: 'module',
    });
    const cancel = () => {
      worker.terminate();
      reject(signal.reason as Error);
    };
    const finish = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data: reply }: MessageEvent<ReadReply>) => {
      if (reply.type === 'progress') return onProgress(reply.done);
      finish();
      if (reply.type === 'read') resolve(reply.scores);
      else reject(new Error(FAILED));
    };
    worker.onerror = (event) => {
      console.error('Reading worker could not run:', event.message);
      finish();
      reject(new Error(FAILED));
    };
    const modelUrl = new URL(`${import.meta.env.BASE_URL}reader/reader.onnx`, location.href).href;
    worker.postMessage({ modelUrl, cells } satisfies ReadRequest);
  });
}
