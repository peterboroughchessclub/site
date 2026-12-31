/** From the cells of one or two sheets to the game they hold. Used beside the photo and on the board. */
import { lookForRowsAgain } from '../../core/reconstruction/forgotten-row';
import { weighMoves } from '../../core/reconstruction/weigh-moves';
import { PositionJudge } from '../../services/position-judge';
import { readCells } from '../../services/recognition/read-cells';
import type { FoundGame } from '../../services/reconstruction/messages';
import { openSearch, type OpenSearch } from '../../services/reconstruction/open-search';
import type { MoveCell } from '../../services/scoresheet/pipeline';
import { connectWorker } from '../../services/stockfish';
import type { Decisions } from '../../services/storage';

export interface Progress {
  readonly step: 'reading' | 'searching' | 'checking';
  readonly done: number;
  readonly total: number;
}

export type Cells = readonly MoveCell[];

/**
 * Reading is slow and never changes, so corrections only repeat the search. A WeakMap
 * forgets the scores as soon as nobody uses the cells they belong to.
 */
const scoresOf = new WeakMap<Cells, readonly (Float32Array | null)[]>();

/** The last game found, so that coming back from the board does not repeat the search. */
let last: { sheets: readonly Cells[]; decisions: Decisions; found: FoundGame } | null = null;

export function recall(sheets: readonly Cells[], { known, ends, notations, castling }: Decisions): FoundGame | null {
  if (!last || last.sheets.length !== sheets.length) return null;
  const { found, decisions } = last;
  const isSame =
    sheets.every((cells, index) => cells === last?.sheets[index]) &&
    known === decisions.known &&
    ends === decisions.ends &&
    castling === decisions.castling &&
    found.notations.every((notation, index) => (notations[index] ?? notation) === notation);
  return isSame ? found : null;
}

export function remember(sheets: readonly Cells[], decisions: Decisions, found: FoundGame): void {
  last = { sheets, decisions, found };
}

/** Rejects when the signal is aborted, and reports nothing after that. */
export async function readGame(
  sheets: readonly Cells[],
  decisions: Decisions,
  signal: AbortSignal,
  onProgress: (progress: Progress) => void = () => undefined,
): Promise<FoundGame> {
  const { known, notations, ends, castling = [] } = decisions;
  const report = (step: Progress['step']) => (done: number, total: number) => {
    if (!signal.aborted) onProgress({ step, done, total });
  };
  await readAll(sheets, signal, report('reading'));
  signal.throwIfAborted();
  const judge = new PositionJudge(connectWorker);
  // It loads while the game is searched.
  judge.start();
  const search = openSearch(
    sheets.map((cells, sheet) => {
      const end = ends[sheet] ?? cells.length;
      return {
        cells: cells.map(({ written }, index) => ({
          scores: scoresOf.get(cells)?.[index] ?? null,
          written: written && index < end,
          castles: castling.find((own) => own.sheet === sheet && own.cell === index)?.san ?? null,
        })),
        notation: notations[sheet] ?? null,
      };
    }),
    signal,
  );
  let found: FoundGame;
  try {
    found = await search.find(known, report('searching'));
    found = await check(found, known.length, search, judge, signal, report('checking'));
  } finally {
    search.close();
    judge.close();
  }
  signal.throwIfAborted();
  remember(sheets, decisions, found);
  return found;
}

/** On a slow phone, an answer that is a little less good is better than a long wait. */
const LONGEST_CHECK_MS = 30_000;
/** The same after a correction, when someone is waiting to go on. */
const LONGEST_CHECK_AGAIN_MS = 8_000;

/** Lets the engine point at odd moves, and weigh the open choices. Without it, the game is still a good one. */
async function check(
  found: FoundGame,
  known: number,
  search: OpenSearch,
  judge: PositionJudge,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<FoundGame> {
  const stop = () => judge.close();
  signal.addEventListener('abort', stop, { once: true });
  try {
    const judging = {
      known,
      whiteShare: judge.whiteShare,
      search: (sans: readonly string[]) => search.find(sans),
      score: search.score,
      rows: search.rows,
      clashes: search.clashes,
      ahead: search.helpers,
    };
    const until = Date.now() + (known > 0 ? LONGEST_CHECK_AGAIN_MS : LONGEST_CHECK_MS);
    const isLate = () => Date.now() > until;
    const whole = await lookForRowsAgain(found, { ...judging, onProgress, isLate });
    return await weighMoves(whole, judging);
  } catch (error) {
    if (!signal.aborted) console.error('The engine could not weigh the moves:', error);
    return found;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

async function readAll(
  sheets: readonly Cells[],
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
) {
  const unread = sheets.filter((cells) => !scoresOf.has(cells));
  const written = unread.flatMap((cells) => cells.filter((cell) => cell.written));
  if (unread.length === 0) return;
  onProgress(0, 1);
  const read = await readCells(
    written.map((cell) => cell.image),
    { signal, onProgress },
  );
  const scores = new Map(written.map((cell, index) => [cell, read[index] ?? null]));
  for (const cells of unread) scoresOf.set(cells, cells.map((cell) => scores.get(cell) ?? null));
}
