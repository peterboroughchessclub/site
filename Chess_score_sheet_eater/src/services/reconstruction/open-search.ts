import type { Beginning, Clash, ForgottenRows, ReconstructedMove } from '../../core/reconstruction/reconstruct';
import type { FoundGame, ReadSheet, SearchReply, SearchRequest } from './messages';

/** Answers questions about the same sheets, one at a time. */
export interface OpenSearch {
  /** The most likely game that starts with these moves. */
  readonly find: (known: readonly string[], onProgress?: (done: number, total: number) => void) => Promise<FoundGame>;
  /** See `GameSearch.scoreBeginnings`. */
  readonly score: (beginnings: readonly (readonly string[])[]) => Promise<readonly Beginning[]>;
  /** See `GameSearch.clashes`. */
  readonly clashes: (game: { readonly moves: readonly ReconstructedMove[] }) => Promise<readonly Clash[]>;
  /** See `GameSearch.forgottenRows`. */
  readonly rows: (
    game: { readonly moves: readonly ReconstructedMove[] },
    ply: number,
    trouble: number,
  ) => Promise<ForgottenRows>;
  readonly close: () => void;
}

/**
 * Starts a worker that stays for all questions about these sheets, because much of what it
 * works out for one helps with the next. A busy worker cannot listen for "stop", but it can be
 * ended from outside, so cancelling simply throws the whole worker away.
 */
export function openSearch(sheets: readonly ReadSheet[], signal: AbortSignal): OpenSearch {
  signal.throwIfAborted();
  const worker = new Worker(new URL('../../workers/reconstruct.worker.ts', import.meta.url), {
    type: 'module',
  });
  const send = (request: SearchRequest) => worker.postMessage(request);
  let onReply: (reply: SearchReply) => void = () => undefined;
  let onError: (error: Error) => void = () => undefined;

  const close = () => {
    worker.terminate();
    signal.removeEventListener('abort', cancel);
  };
  const cancel = () => {
    close();
    onError(signal.reason as Error);
  };
  signal.addEventListener('abort', cancel, { once: true });
  worker.onmessage = ({ data }: MessageEvent<SearchReply>) => onReply(data);
  worker.onerror = (event) => {
    console.error('Reconstruction worker could not run:', event.message);
    onError(new Error('The game search could not be loaded. Check your connection and try again.'));
  };
  send({ type: 'open', sheets });

  const ask = <Answer>(request: SearchRequest, answerIn: (reply: SearchReply) => Answer | undefined) =>
    new Promise<Answer>((resolve, reject) => {
      signal.throwIfAborted();
      onError = reject;
      onReply = (reply) => {
        const answer = answerIn(reply);
        if (reply.type === 'failed') reject(new Error(reply.error));
        else if (answer !== undefined) resolve(answer);
      };
      send(request);
    });

  return {
    find: (known, onProgress) =>
      ask({ type: 'find', known }, (reply) => {
        if (reply.type === 'progress') onProgress?.(reply.done, reply.total);
        return reply.type === 'found' ? reply.game : undefined;
      }),
    score: (beginnings) =>
      ask({ type: 'score', beginnings }, (reply) => (reply.type === 'scored' ? reply.tried : undefined)),
    clashes: ({ moves }) =>
      ask({ type: 'clashes', game: { moves } }, (reply) => (reply.type === 'clashed' ? reply.clashes : undefined)),
    rows: ({ moves }, ply, trouble) =>
      ask({ type: 'rows', game: { moves }, ply, trouble }, (reply) => (reply.type === 'rowsTried' ? reply.rows : undefined)),
    close,
  };
}
