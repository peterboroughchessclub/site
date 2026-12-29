/**
 * Reads the Universal Chess Interface (UCI): lines of text such as
 * `info depth 12 multipv 1 score cp 35 nodes 90210 time 81 pv e2e4 e7e5`.
 */

/** As the engine reports it: positive is good for the side to move. */
export type Score =
  | { readonly kind: 'cp'; readonly value: number }
  | { readonly kind: 'mate'; readonly value: number };

export interface SearchInfo {
  readonly type: 'info';
  readonly depth: number;
  /** 1 for the best line, 2 for the second best, and so on. */
  readonly rank: number;
  readonly score: Score;
  readonly nodes: number;
  readonly timeMs: number;
  /** The expected continuation, in UCI notation (e2e4, e7e8q). */
  readonly pv: readonly string[];
}

export type UciMessage =
  | { readonly type: 'uciok' }
  | { readonly type: 'readyok' }
  | { readonly type: 'bestmove' }
  | SearchInfo;

/** Returns null for lines the app has no use for. */
export function parseUciLine(line: string): UciMessage | null {
  const words = line.trim().split(/\s+/);
  switch (words[0]) {
    case 'uciok':
      return { type: 'uciok' };
    case 'readyok':
      return { type: 'readyok' };
    case 'bestmove':
      return { type: 'bestmove' };
    case 'info':
      return parseInfo(words);
    default:
      return null;
  }
}

function parseInfo(words: readonly string[]): SearchInfo | null {
  // "lowerbound" and "upperbound" are provisional scores from inside a search step.
  if (words[1] === 'string' || words.includes('lowerbound') || words.includes('upperbound')) {
    return null;
  }

  const numberAfter = (key: string): number | null => {
    const index = words.indexOf(key);
    const value = index === -1 ? NaN : Number(words[index + 1]);
    return Number.isFinite(value) ? value : null;
  };

  const depth = numberAfter('depth');
  const cp = numberAfter('cp');
  const mate = numberAfter('mate');
  const pvStart = words.indexOf('pv');
  if (depth === null || pvStart === -1 || (cp === null && mate === null)) return null;

  return {
    type: 'info',
    depth,
    rank: numberAfter('multipv') ?? 1,
    score: mate !== null ? { kind: 'mate', value: mate } : { kind: 'cp', value: cp ?? 0 },
    nodes: numberAfter('nodes') ?? 0,
    timeMs: numberAfter('time') ?? 0,
    pv: words.slice(pvStart + 1),
  };
}
