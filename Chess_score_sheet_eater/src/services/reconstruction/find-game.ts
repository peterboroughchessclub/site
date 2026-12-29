import type { FoundGame, SearchReply, SearchRequest } from './messages';

interface SearchOptions {
  readonly signal: AbortSignal;
  readonly onProgress: (done: number, total: number) => void;
}

/**
 * Runs one search in a worker of its own. A busy worker cannot listen for "stop", but it
 * can be ended from outside, so cancelling simply throws the whole worker away.
 */
export function findGame(
  request: SearchRequest,
  { signal, onProgress }: SearchOptions,
): Promise<FoundGame> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/reconstruct.worker.ts', import.meta.url), {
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
    worker.onmessage = ({ data: reply }: MessageEvent<SearchReply>) => {
      if (reply.type === 'progress') return onProgress(reply.done, reply.total);
      finish();
      if (reply.type === 'found') resolve(reply.game);
      else reject(new Error(reply.error));
    };
    worker.onerror = (event) => {
      console.error('Reconstruction worker could not run:', event.message);
      finish();
      reject(new Error('The game search could not be loaded. Check your connection and try again.'));
    };
    worker.postMessage(request);
  });
}
