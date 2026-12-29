/**
 * Reads handwritten cells with the app's own model (see training/README.md). The model and
 * its runtime are files of this app, so nothing leaves the device.
 */
import type { GrayImage } from '../../core/scoresheet/image';
import type { ReadReply, ReadRequest } from './messages';

export interface ReadOptions {
  readonly signal: AbortSignal;
  readonly onProgress: (done: number, total: number) => void;
}

const FAILED = 'The handwriting reader could not be loaded. Check your connection and try again.';

/** The model's scores for each cell, in the same order. Cancelling ends the worker. */
export function readCells(
  cells: readonly GrayImage[],
  { signal, onProgress }: ReadOptions,
): Promise<readonly Float32Array[]> {
  return new Promise((resolve, reject) => {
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
      if (reply.type === 'progress') return onProgress(reply.done, reply.total);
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
