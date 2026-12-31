import type { Beginning, Clash, ForgottenRows, ReconstructedMove } from '../../core/reconstruction/reconstruct';
import { helpersFor } from '../cores';
import type { FoundGame, ReadSheet, SearchReply, SearchRequest } from './messages';

/** Answers questions about the same sheets. */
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
  /** How many workers there are besides the first. */
  readonly helpers: number;
  readonly close: () => void;
}

/** Besides the first. */
const MOST_HELPERS = 3;

/**
 * Starts a worker that stays for all questions about these sheets, because much of what it
 * works out for one helps with the next. Once it has found a game, helpers join it for the shorter questions.
 */
export function openSearch(sheets: readonly ReadSheet[], signal: AbortSignal): OpenSearch {
  const first = openWorker(sheets, signal);
  const workers = [first];
  // Of two sheets, only the first worker knows which cells it put together.
  const helpers = sheets.length === 1 ? helpersFor(MOST_HELPERS + 1) - 1 : 0;
  /** Whoever has the least to do. */
  const next = () => workers.reduce((least, worker) => (worker.waiting() < least.waiting() ? worker : least));

  return {
    helpers,
    find: async (known, onProgress) => {
      const found = await first.ask({ type: 'find', known }, (reply) => {
        if (reply.type === 'progress') onProgress?.(reply.done, reply.total);
        return reply.type === 'found' ? reply.game : undefined;
      });
      if (workers.length === 1) {
        // The notation is known now, so that the helpers need not find out again.
        const read = sheets.map((sheet, index) => ({ ...sheet, notation: found.notations[index] ?? sheet.notation }));
        for (let count = 0; count < helpers; count++) workers.push(openWorker(read, signal));
      }
      return found;
    },
    score: (beginnings) =>
      next().ask({ type: 'score', beginnings }, (reply) => (reply.type === 'scored' ? reply.tried : undefined)),
    clashes: ({ moves }) =>
      next().ask({ type: 'clashes', game: { moves } }, (reply) => (reply.type === 'clashed' ? reply.clashes : undefined)),
    rows: ({ moves }, ply, trouble) =>
      next().ask({ type: 'rows', game: { moves }, ply, trouble }, (reply) =>
        reply.type === 'rowsTried' ? reply.rows : undefined,
      ),
    close: () => workers.forEach((worker) => worker.close()),
  };
}

interface SearchWorker {
  /** Questions wait in line. */
  readonly ask: <Answer>(request: SearchRequest, answerIn: (reply: SearchReply) => Answer | undefined) => Promise<Answer>;
  /** How many questions it has not answered yet. */
  readonly waiting: () => number;
  readonly close: () => void;
}

/**
 * A busy worker cannot listen for "stop", but it can be ended from outside, so cancelling simply throws the whole
 * worker away.
 */
function openWorker(sheets: readonly ReadSheet[], signal: AbortSignal): SearchWorker {
  signal.throwIfAborted();
  const worker = new Worker(new URL('../../workers/reconstruct.worker.ts', import.meta.url), {
    type: 'module',
  });
  const send = (request: SearchRequest) => worker.postMessage(request);
  let onReply: (reply: SearchReply) => void = () => undefined;
  let onError: (error: Error) => void = () => undefined;
  let line: Promise<unknown> = Promise.resolve();
  let waiting = 0;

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

  const askNow = <Answer>(request: SearchRequest, answerIn: (reply: SearchReply) => Answer | undefined) =>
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
    ask: (request, answerIn) => {
      waiting += 1;
      const answer = line.then(() => askNow(request, answerIn)).finally(() => (waiting -= 1));
      line = answer.catch(() => undefined);
      return answer;
    },
    waiting: () => waiting,
    close,
  };
}
