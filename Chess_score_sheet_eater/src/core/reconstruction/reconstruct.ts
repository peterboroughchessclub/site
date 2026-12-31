/**
 * Finds the most likely game behind a scoresheet, or behind both players' sheets.
 *
 * No cell is decided on its own. This is a beam search: it goes through the cells in
 * order while keeping the most likely games so far, and extends each with every legal
 * move. A doubtful cell is settled by whatever makes sense of the later ones.
 *
 * With two sheets, each step takes a cell from both, and a move has to explain the two
 * together. Both players make mistakes, but seldom the same one.
 *
 * People also make mistakes when writing, so a cell may, at a price, hold the wrong move,
 * no move, or a repeated one, and a move may be missing altogether.
 *
 * Nothing here judges whether a move is good. Only where a choice stays open does
 * `weigh-moves.ts` ask an engine.
 */
import { legalMoves, parseFen, positionKey, type LegalMove, type Position } from '../chess/position';
import { candidateFor, NOTATIONS, type Notation } from '../recognition/notation';
import { scoreCandidate, type CellReading } from '../recognition/reading';
import { pairCells, pairInOrder } from './pair-cells';

export interface Entry {
  readonly reading: CellReading;
  /** False for an empty cell. */
  readonly written: boolean;
}

export interface WrittenSheet {
  /** The cells, in the order in which a player fills them in. */
  readonly entries: readonly Entry[];
  readonly notation: Notation;
}

export interface Option {
  readonly san: string;
  readonly probability: number;
}

export interface ReconstructedMove {
  readonly san: string;
  /** For each sheet the cell it was read from, or null if that sheet does not have it. */
  readonly cells: readonly (number | null)[];
  /** How sure the search is, from 0 to 1, if every move before this one is right. */
  readonly probability: number;
  /** Other legal moves that would explain the ink, likeliest first. */
  readonly alternatives: readonly Option[];
  /** False if the ink looks like something else, so the writer may have made a mistake. */
  readonly matchesInk: boolean;
  /** The legal moves that look most like the ink, whatever the rest of the game says of them. */
  readonly lookalikes?: readonly string[];
  /** What the cell clearly says instead, if that is impossible here. A move before it may be missing. */
  readonly says?: string;
}

export interface SheetCell {
  readonly sheet: number;
  readonly cell: number;
}

export interface Reconstruction {
  readonly moves: readonly ReconstructedMove[];
  /** Written cells that hold no move of the game. */
  readonly unused: readonly SheetCell[];
  /** The log-likelihood of the best game, for comparing notations. */
  readonly score: number;
  /**
   * How badly two sheets fit one game: what each pair of cells loses by having to agree.
   * It is small for two sheets of the same game, and 0 for a single sheet.
   */
  readonly conflict: number;
}

interface SearchOptions {
  /** The first moves of the game, in SAN, if they are already known. */
  readonly known?: readonly string[];
  /** How many games to keep after each cell. More is slower and more thorough. */
  readonly beam?: number;
  readonly onProgress?: (done: number, total: number) => void;
}

/**
 * What each kind of slip by the writer costs, as a negative log-probability.
 *
 * With some 30 legal moves in a position, each additional move in a game divides its
 * probability by 30, or adds 3.4. That is included here: it makes a missing move dearer,
 * and a cell without a move cheaper.
 */
const PRICE = {
  /** Another move was written than the one played: about 1 cell in 50. */
  wrongMove: 4,
  /** A written cell with something other than a move in it. */
  unusedCell: 4,
  /** The previous move written again. */
  repeatedMove: 3,
  /** Words such as "Resigns" after the last move. */
  ending: 1,
  /** A move that was never written down, including the choice of which it was. */
  missingMove: 9,
  /**
   * A forgotten row: a move by each side. Forgetting two at once is hardly less likely than forgetting one. But only
   * `forgottenRows` counts it like this. Otherwise every missing move would invite a second one, almost for free.
   */
  missingRow: 10,
  /** An empty cell that the writer passed over. */
  emptyCell: 3,
};
/**
 * A long tail from the row above can make an empty cell look written. From this
 * log-likelihood of nothing at all, it counts as empty. On real sheets such cells score
 * above -0.2, and the faintest real move -1.1.
 */
const BLANK = -0.5;
/** So many empty cells in a row, three whole moves, are seldom left by someone still writing. */
const LONG_GAP = 6;
const DEFAULT_BEAM = 120;
const QUICK_BEAM = 20;
/** How many cells after a move show whether it was the right one: eight moves by each side. */
const NEXT_CELLS = 16;
/** A move that explains its cell this well, as a log-likelihood, needs no other explanation. */
const CLEAR = -1;
/** How much better something else must explain a cell before the move there is suspect. */
const CLASH = 3;
/** Everything that people write for a move, whatever the position. */
const ANY_MOVE = [...'abcdefgh'].flatMap((file) =>
  [...'12345678'].flatMap((rank) => ['', 'N', 'B', 'R', 'Q', 'K'].map((piece) => piece + file + rank)),
);
/** How much a game with a forgotten row is better than its score says. */
export const ROW_ALLOWANCE = 2 * PRICE.missingMove - PRICE.missingRow;
/** How many cells from the one that made no sense show whether a forgotten row explains it. */
const CELLS_AFTER_ROW = 8;
/** Enough for nearly all pairs of moves in a position. */
const MOST_ROWS = 1500;
/** Missing moves are only looked for behind the best game in this many: each try is costly. */
const GAP_SHARE = 20;
/** Games this much less likely than the best one are dropped at once. */
const HOPELESS = 22;
/** How many searches to remember. The same question often comes twice, first as a trial. */
const MOST_REMEMBERED = 20;
/** Stands for a known move that is still to be chosen. */
const UNDECIDED = '?';
/**
 * How many later cells may speak for or against a move. Looking further ahead gives false
 * certainty: after a long search all surviving games share the same early moves, only
 * because the rest had to be dropped to make room.
 */
const LOOK_AHEAD = 6;
/** How many positions to remember. More take hundreds of megabytes, which a phone may not have, and are hardly faster. */
const MOST_POSITIONS = 12_000;
const MAX_ALTERNATIVES = 4;
const MAX_LOOKALIKES = 12;
/** A move less sure than this is compared with its rivals over the whole rest of the game. */
const UNSETTLED = 0.9;
/** Rivals less likely than this are not worth that. */
const RIVAL = 0.02;
/**
 * If the next few cells speak this strongly against a move, the user should see it, even if
 * the rest of the game speaks for it.
 */
const DISPUTED = 0.1;
/** How many games to keep for each rival. */
const RIVAL_BEAM = 20;
/** A rival this far behind, as a log-likelihood, is one in 3000. */
const GIVEN_UP = 8;
/**
 * How much rarer other first moves are than e4 and d4, as negative log-probabilities. The first cell has no moves before
 * it to help, and a wrong first move spoils many after it. A cell that is clear outweighs this easily.
 */
const FIRST_MOVES: Readonly<Record<string, number>> = { e4: 0, d4: 0, Nf3: 1.5, c4: 1.5 };
const OTHER_FIRST_MOVE = 3.5;
const FIRST_POSITION = positionKey(parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
/** Written where a move would be, when the game is over. */
const ENDINGS = ['Resigns', 'Resign', 'resigned', '1-0', '0-1', '1/2', '1/2-1/2', 'draw', 'Drawn'];

/** One written cell. */
interface Source {
  readonly reading: CellReading;
  readonly notation: Notation;
  /** Whether nothing is written after it on its sheet. */
  readonly isLast: boolean;
  readonly castling: Castling | null;
}

/** A cell that looks like castling, so neither that king nor its rook should have moved before. */
interface Castling {
  /** As in FEN: K, Q, k or q. */
  readonly right: string;
  /** What a game in which it is impossible will at least lose at this cell. */
  readonly cost: number;
}

/** The written cells for one move: none, one, or one from each sheet. */
type Step = readonly Source[];

interface FoundMove extends Omit<ReconstructedMove, 'cells'> {
  readonly step: number | null;
}

/** The best game, with its moves tied to steps instead of cells. */
interface Found {
  readonly moves: readonly FoundMove[];
  /** Steps without a move. */
  readonly unused: readonly number[];
  readonly score: number;
}

/** Work that comes up again and again in the searches of one game. */
interface Shared {
  /** By position. */
  readonly moves: Map<number, MovesFrom>;
  /** By step and move: how well the move explains each cell. */
  readonly ink: Map<Step, Map<number, readonly number[]>>;
  /** By step: the castling that seems to come after it. */
  readonly castling: Map<Step, readonly Castling[]>;
}

interface MovesFrom {
  readonly moves: readonly LegalMove[];
  /** See `inkKey`. */
  readonly inkKeys: readonly number[];
}

/** A position reached after some number of steps. Games that meet here are merged. */
interface Node {
  readonly position: Position;
  /** See `positionKey`. */
  readonly key: number;
  /** How many of the known moves have been played. */
  readonly known: number;
  /** The score of the best single game reaching this position, and its last step. */
  readonly best: number;
  readonly bestEdge: Edge | null;
  readonly edges: Edge[];
}

interface Edge {
  readonly from: Node;
  /** Moves missing from the sheet, played before the one in this step: none, one, or a whole row. */
  readonly missing: readonly LegalMove[];
  /** The move in this step, or null if it holds none. */
  readonly move: LegalMove | null;
  readonly matchesInk: boolean;
  readonly score: number;
}

/**
 * Everything that could have happened at one step. There are thousands and few are kept, so these are
 * columns of a table: an object for each would take longer than all the rest.
 */
class Ways {
  readonly from: Node[] = [];
  readonly missing: (readonly LegalMove[])[] = [];
  readonly move: (LegalMove | null)[] = [];
  readonly matchesInk: boolean[] = [];
  readonly score: number[] = [];
  /** The score of the whole game up to here, less what a later castling says against it. */
  readonly rank: number[] = [];
  top = -Infinity;
  /** Whether these depend on a known move that is still `UNDECIDED`. */
  needsUndecided = false;

  edge(index: number): Edge {
    return {
      from: this.from[index] as Node,
      missing: this.missing[index] ?? NONE,
      move: this.move[index] ?? null,
      matchesInk: this.matchesInk[index] ?? false,
      score: this.score[index] ?? 0,
    };
  }

  /** The ways within `HOPELESS` of the best, likeliest first. They are sorted a few at a time, as someone asks. */
  *likeliestFirst(): Generator<number> {
    const groups: number[][] = [];
    this.rank.forEach((rank, index) => {
      const behind = this.top - rank;
      if (behind <= HOPELESS) (groups[Math.floor(behind * GROUPS)] ??= []).push(index);
    });
    for (const group of groups) {
      if (group) yield* group.sort((a, b) => (this.rank[b] ?? 0) - (this.rank[a] ?? 0));
    }
  }
}
const NONE: readonly LegalMove[] = [];
const sansOf = (moves: readonly LegalMove[]) => moves.map(({ san }) => san).join(' ');
/** For each step of 1 in the log-likelihood. */
const GROUPS = 4;

/** The game that most likely goes on from some first moves, as far as the next cells tell. */
export interface Beginning {
  /** How well it fits, as a log-likelihood. */
  readonly score: number;
  readonly moves: readonly string[];
}

export interface Clash {
  readonly ply: number;
  /** What the cell seems to say, or null if the move is on no sheet. */
  readonly says: string | null;
  /** How much better that explains the cell, as a log-likelihood. */
  readonly strength: number;
}

export interface ForgottenRows {
  /** How well the cells fit without a forgotten row, as a log-likelihood. */
  readonly without: number;
  /** Two moves that may have been forgotten here, and how well the cells then fit. Many fit equally well. */
  readonly rows: readonly { readonly moves: readonly [string, string]; readonly score: number }[];
}

/** @param sheets one sheet, or both players' sheets of the same game */
export function reconstruct(
  start: Position,
  sheets: readonly WrittenSheet[],
  options: SearchOptions = {},
): Reconstruction {
  return new GameSearch(start, sheets).reconstruct(options);
}

/**
 * Several searches for the same game. They meet the same positions again and again, so what was
 * worked out about those is kept.
 */
export class GameSearch {
  private readonly start: Position;
  private readonly columns: readonly (Source | null)[][];
  private readonly moves: Shared['moves'] = new Map();
  private readonly ink: Shared['ink'] = new Map();
  private readonly steps = new Map<string, Step>();
  private pairs: CellsOfStep[] | null = null;
  /** By the known moves. */
  private readonly remembered = new Map<string, { readonly pairs: CellsOfStep[]; readonly found: Reconstruction }>();

  constructor(start: Position, sheets: readonly WrittenSheet[]) {
    this.start = start;
    this.columns = sheets.map(sourcesOf);
  }

  /** See the function of this name. */
  reconstruct(options: SearchOptions = {}): Reconstruction {
    const question = `${options.beam ?? ''} ${(options.known ?? []).join(' ')}`;
    const before = this.remembered.get(question);
    if (before) {
      this.pairs = before.pairs;
      return before.found;
    }
    const { pairs, separate } = this.pairUp(options.known ?? []);
    this.pairs = pairs;
    const game = this.search(pairs, options);
    const shared = Math.max(1, Math.min(...this.columns.map(({ length }) => length)));
    const found = {
      ...toCells(game, pairs, this.columns),
      conflict: separate === null ? 0 : Math.max(0, separate - game.score) / shared,
    };
    if (this.remembered.size >= MOST_REMEMBERED) this.remembered.clear();
    this.remembered.set(question, { pairs, found });
    return found;
  }

  /** How well the likeliest game fits, from a narrow search that does not look into any doubts. */
  quickScore(): number {
    const steps = this.stepsOf(this.pairUp([]).pairs);
    return findLayers(this.start, steps, this.shared(steps), { beam: QUICK_BEAM }).at(-1)?.[0]?.best ?? 0;
  }

  /**
   * Tries several beginnings against the cells just after them. This is a quick comparison of
   * moves for one place, and says nothing about the rest of the game.
   */
  scoreBeginnings(beginnings: readonly (readonly string[])[]): Beginning[] {
    const pairs = this.pairs ?? this.pairUp((beginnings[0] ?? []).slice(0, -1)).pairs;
    const steps = this.stepsOf(pairs);
    const work = this.shared(steps);
    const shared = this.sharedBeginning(beginnings, steps, work);
    return beginnings.map((known) => {
      let { layer } = shared;
      for (const step of steps.slice(shared.steps, known.length + NEXT_CELLS)) {
        layer = merge(extend(layer, step, known, work, 1), known, QUICK_BEAM);
      }
      const moves: string[] = [];
      for (let edge = layer[0]?.bestEdge; edge; edge = edge.from.bestEdge) {
        if (edge.move) moves.unshift(edge.move.san);
        moves.unshift(...edge.missing.map(({ san }) => san));
      }
      return { score: layer[0]?.best ?? -Infinity, moves };
    });
  }

  /**
   * The beginnings mostly differ only in their last move, so as long as no game comes near that one, the same work serves
   * them all.
   */
  private sharedBeginning(beginnings: readonly (readonly string[])[], steps: readonly Step[], work: Shared) {
    let layer = [nodeAt(this.start)];
    const [first = []] = beginnings;
    const start = first.slice(0, -1);
    const isShared = beginnings.every((own) => own.length === first.length && start.every((san, ply) => san === own[ply]));
    if (!isShared) return { layer, steps: 0 };
    const known = [...start, UNDECIDED];
    let done = 0;
    for (const step of steps.slice(0, start.length)) {
      const ways = extend(layer, step, known, work, 1);
      if (ways.needsUndecided) break;
      layer = merge(ways, known, QUICK_BEAM);
      done += 1;
    }
    return { layer, steps: done };
  }

  /**
   * The moves whose cell clearly says something else, which would then be illegal there. Moves that are on no sheet
   * count as well.
   */
  clashes(game: Pick<Reconstruction, 'moves'>): Clash[] {
    return game.moves.flatMap((move, ply): Clash[] => {
      const cells = move.cells.flatMap((cell, sheet) => {
        const source = cell === null ? null : this.columns[sheet]?.[cell];
        return source ? [source] : [];
      });
      if (cells.length === 0) return [{ ply, says: null, strength: PRICE.missingMove }];
      const position = this.positionBefore(game, ply);
      const played = position && legalMoves(position).find(({ san }) => san === move.san);
      if (!played) return [];
      // With two sheets, one that agrees with the move is enough.
      const said = cells.map(({ reading, notation }) => {
        const own = scoreCandidate(reading, candidateFor(played, notation));
        let best = { san: move.san, score: own };
        if (notation === 'algebraic' && own < CLEAR) {
          for (const san of ANY_MOVE) {
            const score = reading.logLikelihood(san);
            if (score > best.score) best = { san, score };
          }
        }
        return { ...best, strength: best.score - own };
      });
      const weakest = said.reduce((one, other) => (other.strength < one.strength ? other : one));
      return weakest.strength > CLASH ? [{ ply, says: weakest.san, strength: weakest.strength }] : [];
    });
  }

  private positionBefore({ moves }: Pick<Reconstruction, 'moves'>, ply: number): Position | null {
    let position = this.start;
    for (const { san } of moves.slice(0, ply)) {
      const move = legalMoves(position).find((own) => own.san === san);
      if (!move) return null;
      position = move.next;
    }
    return position;
  }

  /**
   * Tries whether a row was forgotten just before the move at `ply`: every pair of moves there, against the cells up to
   * the one that made no sense, and some after it.
   *
   * @param game the most likely game without a forgotten row
   * @param trouble the first move that does not look like its cell
   */
  forgottenRows(game: Pick<Reconstruction, 'moves'>, ply: number, trouble: number): ForgottenRows {
    const pairs = this.pairs ?? this.pairUp([]).pairs;
    const steps = this.stepsOf(pairs);
    const work = this.shared(steps);
    /** The step of the first move from here on that is on a sheet. */
    const stepFrom = (from: number) => {
      const cells = game.moves.slice(from).find((move) => move.cells.some((cell) => cell !== null))?.cells ?? [];
      const step = pairs.findIndex((own) => own.some((cell, sheet) => cell !== null && cell === cells[sheet]));
      return step < 0 ? steps.length : step;
    };
    const later = steps.slice(stepFrom(ply), stepFrom(trouble) + CELLS_AFTER_ROW);

    const start = this.positionBefore(game, ply);
    if (!start) return { without: 0, rows: [] };
    let plain = [nodeAt(start)];
    for (const step of later) plain = merge(extend(plain, step, [], work, 1), [], QUICK_BEAM);

    const rowOf = new Map<Node, readonly [string, string]>();
    let layer = legalMoves(start).flatMap((first) =>
      legalMoves(first.next).map((second) => {
        const node = { ...nodeAt(second.next), best: -PRICE.missingRow };
        rowOf.set(node, [first.san, second.san]);
        return node;
      }),
    );
    for (const step of later) {
      layer = merge(extend(layer, step, [], work, 0), [], MOST_ROWS);
      const top = layer[0]?.best ?? 0;
      layer = layer.filter(({ best }) => best > top - PRICE.wrongMove);
    }
    const scores = new Map<Node, number>();
    for (const node of layer) {
      let first = node;
      while (first.bestEdge) first = first.bestEdge.from;
      if (!scores.has(first)) scores.set(first, node.best);
    }
    return {
      without: plain[0]?.best ?? -Infinity,
      rows: [...scores].flatMap(([node, score]) => {
        const moves = rowOf.get(node);
        return moves ? [{ moves, score }] : [];
      }),
    };
  }

  /** Which cells of two sheets belong together. One sheet has nothing to pair. */
  private pairUp(known: readonly string[]): { pairs: CellsOfStep[]; separate: number | null } {
    const [first, second] = this.columns;
    if (!first || !second) return { pairs: (first ?? []).map((_, cell) => [cell]), separate: null };

    const quick = { known, beam: QUICK_BEAM };
    // What each sheet seems to say by itself shows best which cells belong together.
    const alone = [first, second].map((column, sheet) =>
      this.search(column.map((_, cell) => (sheet === 0 ? [cell, null] : [null, cell])), quick),
    );
    const [one = [], two = []] = alone.map((found, sheet) => {
      const sans = new Map(found?.moves.map(({ step, san }) => [step, san]));
      return (this.columns[sheet] ?? []).map((_, cell) => sans.get(cell) ?? null);
    });
    const inOrder = pairInOrder(first.length, second.length);
    const lined = pairCells(one, two);
    const scoreOf = (cells: readonly CellsOfStep[]) => this.search(cells, quick).score;
    const pairs = scoreOf(lined) > scoreOf(inOrder) ? lined : inOrder;
    return { pairs, separate: alone.reduce((sum, found) => sum + (found?.score ?? 0), 0) };
  }

  private search(cells: readonly CellsOfStep[], options: SearchOptions): Found {
    const steps = this.stepsOf(cells);
    return search(this.start, steps, this.shared(steps), options);
  }

  private stepsOf(cells: readonly CellsOfStep[]): Step[] {
    return cells.map((own) => {
      const key = own.join();
      const step =
        this.steps.get(key) ??
        own.flatMap((cell, sheet) => (cell === null ? [] : (this.columns[sheet]?.[cell] ?? [])));
      this.steps.set(key, step);
      return step;
    });
  }

  private shared(steps: readonly Step[]): Shared {
    return { moves: this.moves, ink: this.ink, castling: castlingAfter(steps) };
  }
}

/** The notation in which the whole sheet makes the most sense, from a quick, narrow search. */
export function chooseNotation(start: Position, entries: readonly Entry[]): Notation {
  const scored = NOTATIONS.map((notation) => ({
    notation,
    score: new GameSearch(start, [{ entries, notation }]).quickScore(),
  }));
  return scored.reduce((best, next) => (next.score > best.score ? next : best)).notation;
}

function sourcesOf({ entries, notation }: WrittenSheet): (Source | null)[] {
  const isWritten = ({ reading, written }: Entry) => written && reading.logLikelihood('') < BLANK;
  // Blank cells at the end are simply the rest of the sheet.
  const last = lastOfGame(entries.flatMap((entry, index) => (isWritten(entry) ? [index] : [])));
  return entries
    .slice(0, last + 1)
    .map((entry, index) =>
      isWritten(entry)
        ? { reading: entry.reading, notation, isLast: index === last, castling: castlingIn(entry, index) }
        : null,
    );
}

/**
 * Every empty cell before the last written one would become a move, so a smudge near the foot
 * of the sheet must not count as the end. After a long gap, the game only goes on if more is
 * written there than was left out.
 */
function lastOfGame(written: readonly number[]): number {
  const end = written.findIndex((cell, index) => {
    const next = written[index + 1];
    if (next === undefined) return true;
    const gap = next - cell - 1;
    return gap >= LONG_GAP && written.length - index - 1 < gap;
  });
  return written[end] ?? -1;
}

function castlingIn({ reading }: Entry, cell: number): Castling | null {
  const short = reading.logLikelihood('O-O');
  const long = reading.logLikelihood('O-O-O');
  const best = Math.max(short, long);
  if (best <= reading.unrelated) return null;
  const right = short > long ? 'K' : 'Q';
  return {
    // The cells alternate between White's column and Black's.
    right: cell % 2 === 0 ? right : right.toLowerCase(),
    cost: best - Math.max(Math.min(short, long), reading.unrelated - PRICE.wrongMove),
  };
}

type CellsOfStep = readonly (number | null)[];

/** Translates the steps of the search back into the cells of each sheet. */
function toCells(
  { moves, unused, score }: Found,
  cells: readonly CellsOfStep[],
  columns: readonly (Source | null)[][],
): Omit<Reconstruction, 'conflict'> {
  return {
    moves: moves.map(({ step, san, probability, alternatives, matchesInk, lookalikes = [] }) => ({
      san,
      probability,
      alternatives,
      matchesInk,
      lookalikes,
      cells: (step === null ? undefined : cells[step]) ?? columns.map(() => null),
    })),
    unused: unused.flatMap((step) =>
      (cells[step] ?? []).flatMap((cell, sheet) =>
        cell !== null && columns[sheet]?.[cell] ? [{ sheet, cell }] : [],
      ),
    ),
    score,
  };
}

function search(
  start: Position,
  steps: readonly Step[],
  work: Shared,
  options: SearchOptions,
): Found {
  const { known = [], beam = DEFAULT_BEAM } = options;
  const layers = findLayers(start, steps, work, options);
  return describe(layers, known, steps, work, (sans) => search(start, steps, work, { known: sans, beam }));
}

/** The best games after each step. */
function findLayers(
  start: Position,
  steps: readonly Step[],
  work: Shared,
  { known = [], beam = DEFAULT_BEAM, onProgress }: SearchOptions,
): Node[][] {
  let layer: Node[] = [nodeAt(start)];
  const layers: Node[][] = [];
  for (const [index, step] of steps.entries()) {
    layer = merge(extend(layer, step, known, work, beam / GAP_SHARE), known, beam);
    layers.push(layer);
    onProgress?.(index + 1, steps.length);
  }
  return layers;
}

const nodeAt = (start: Position): Node => ({
  position: start,
  key: positionKey(start),
  known: 0,
  best: 0,
  bestEdge: null,
  edges: [],
});

/**
 * Joins the moves of a game to those of a later search that took the first ones for granted.
 * They were assumed there, not confirmed, so the moves before `ply` keep their doubts.
 */
export function continueFrom<Move extends Pick<ReconstructedMove, 'probability' | 'alternatives'>>(
  before: readonly Move[],
  ply: number,
  after: readonly Move[],
): Move[] {
  return after.map((move, index) => {
    const known = index < ply ? before[index] : undefined;
    if (!known) return move;
    return { ...move, probability: known.probability, alternatives: known.alternatives };
  });
}

interface Settled {
  readonly options: readonly Option[];
  /** A move that leads to a better game than the chosen one, which the wide search missed. */
  readonly better: string | null;
}

/**
 * Shares out the probability of the likely rivals for one move again, by how well the whole
 * rest of the sheet fits each. Every rival gets a search of its own, so none is dropped to
 * make room for the games of another. They advance side by side, and one that has fallen
 * far behind, because later moves are impossible after it, is given up.
 *
 * These searches are narrow. Once they lose sight of the best game that is already known, the
 * writing there is too poor for them to prove anything, so only the moves before that count.
 */
function settle(
  options: readonly Option[],
  layerAfter: (san: string) => Node[],
  later: readonly Step[],
  chosen: string,
  /** The keys of its positions after each later step. */
  bestGame: readonly number[],
  known: readonly string[],
  work: Shared,
): Settled {
  const nearby = options.find(({ san }) => san === chosen)?.probability ?? 0;
  if (nearby >= UNSETTLED || nearby < DISPUTED) return { options, better: null };
  const rivals = options
    .filter(({ san, probability }) => san !== '' && probability >= RIVAL)
    .map((option) => ({ option, layer: layerAfter(option.san), score: 0 }));
  const scoreOf = (layer: readonly Node[]) => layer[0]?.best ?? -Infinity;
  for (const rival of rivals) rival.score = scoreOf(rival.layer);

  let running = rivals;
  for (const [index, step] of later.entries()) {
    if (running.length < 2) break;
    const before = rivals.map(({ score }) => score);
    for (const rival of running) {
      const edges = extend(rival.layer, step, known, work, RIVAL_BEAM / GAP_SHARE);
      rival.layer = merge(edges, known, RIVAL_BEAM);
      rival.score = scoreOf(rival.layer);
    }
    const isKept = running.some(({ layer }) => layer.some(({ key }) => key === bestGame[index]));
    if (!isKept) {
      if (index < LOOK_AHEAD) return { options, better: null };
      // What was learnt up to here still counts.
      rivals.forEach((rival, i) => (rival.score = before[i] ?? -Infinity));
      break;
    }
    const top = Math.max(...running.map(({ score }) => score));
    for (const rival of running) if (rival.score < top - GIVEN_UP) rival.score = -Infinity;
    running = running.filter(({ score }) => score > -Infinity);
  }

  const top = Math.max(...rivals.map(({ score }) => score));
  const weightOf = ({ score }: { score: number }) => Math.exp(score - top);
  const total = rivals.reduce((sum, rival) => sum + weightOf(rival), 0);
  const shared = rivals.reduce((sum, { option }) => sum + option.probability, 0);
  const settled = new Map(rivals.map((rival) => [rival.option.san, (shared * weightOf(rival)) / total]));
  const shares = options
    .map(({ san, probability }) => ({ san, probability: settled.get(san) ?? probability }))
    .sort((a, b) => b.probability - a.probability);
  const likeliest = shares[0]?.san ?? chosen;
  return { options: shares, better: likeliest === chosen ? null : likeliest };
}

/** Everything about a move that its spellings depend on. */
const inkKey = ({ code }: LegalMove) => code;

/**
 * Everything that could have happened at one step.
 * @param only leaves out all but this move, after this missing one
 */
function extend(
  layer: readonly Node[],
  step: Step,
  known: readonly string[],
  work: Shared,
  gapParents: number,
  only?: { readonly san: string; readonly missing: string },
): Ways {
  const ways = new Ways();
  // Later castling says that the king has not moved, whatever an earlier cell seems to say.
  // Waiting until the castling itself would be too late: by then, the games in which it is
  // still possible may all have been dropped.
  const later = work.castling.get(step) ?? [];
  const add = (from: Node, missing: readonly LegalMove[], move: LegalMove | null, matchesInk: boolean, score: number) => {
    if (only && (move?.san !== only.san || sansOf(missing) !== only.missing)) return;
    let rank = from.best + score;
    if (rank < ways.top - HOPELESS) return;
    if (later.length > 0) {
      const { castling } = move ?? missing.at(-1) ?? from.position;
      for (const { right, cost } of later) if (!castling.includes(right)) rank -= cost;
      if (rank < ways.top - HOPELESS) return;
    }
    if (rank > ways.top) ways.top = rank;
    ways.from.push(from);
    ways.missing.push(missing);
    ways.move.push(move);
    ways.matchesInk.push(matchesInk);
    ways.score.push(score);
    ways.rank.push(rank);
  };
  const written = step.length > 0;

  // The same moves come up in most of the games, so each is scored only once per step.
  const scores = work.ink.get(step) ?? new Map<number, readonly number[]>();
  work.ink.set(step, scores);
  const inkScores = (move: LegalMove, key: number) => {
    let found = scores.get(key);
    if (!found) {
      found = step.map(({ reading, notation }) =>
        scoreCandidate(reading, candidateFor(move, notation)),
      );
      scores.set(key, found);
    }
    return found;
  };

  /** For each cell, the best explanation that involves no move at all. */
  const noMove = step.map(({ reading, isLast }) => {
    const ending = isLast
      ? Math.max(...ENDINGS.map((word) => reading.logLikelihood(word))) - PRICE.ending
      : -Infinity;
    return Math.max(reading.unrelated - PRICE.unusedCell, ending);
  });

  const movesFrom = (position: Position, key: number, played: number) => {
    let found = work.moves.get(key);
    if (!found) {
      const moves = legalMoves(position);
      found = { moves, inkKeys: moves.map(inkKey) };
      if (work.moves.size >= MOST_POSITIONS) work.moves.clear();
      work.moves.set(key, found);
    }
    const required = known[played];
    if (required === undefined) return found;
    if (required === UNDECIDED) ways.needsUndecided = true;
    const moves = found.moves.filter(({ san }) => san === required);
    return { moves, inkKeys: moves.map(inkKey) };
  };
  /** Ink can only lower a score, so with this many missing moves nothing from here can come near the best. */
  const isHopeless = (from: Node, missing: number) => from.best - missing * PRICE.missingMove < ways.top - HOPELESS;
  const addMoves = (from: Node, missing: readonly LegalMove[]) => {
    if (isHopeless(from, missing.length)) return;
    const position = missing.at(-1)?.next ?? from.position;
    const place = positionKey(position);
    const { moves, inkKeys } = movesFrom(position, place, from.known + missing.length);
    const price = missing.length * PRICE.missingMove;
    for (let at = 0; at < moves.length; at++) {
      const move = moves[at] as LegalMove;
      let score = place === FIRST_POSITION ? -(FIRST_MOVES[move.san] ?? OTHER_FIRST_MOVE) : -price;
      let matchesInk = !written;
      const scores = inkScores(move, inkKeys[at] as number);
      for (let index = 0; index < scores.length; index++) {
        const ink = scores[index] as number;
        const unrelated = step[index]?.reading.unrelated ?? 0;
        // Each writer may have slipped, whatever the other did.
        score += Math.max(ink, unrelated - PRICE.wrongMove);
        if (ink >= unrelated) matchesInk = true;
      }
      // Two slips at once are too unlikely to be worth following.
      if (missing.length > 0 && !matchesInk) continue;
      add(from, missing, move, matchesInk, score);
    }
  };

  layer.forEach((from, rank) => {
    const previous = from.bestEdge?.move;
    const repeated = previous ? inkScores(previous, inkKey(previous)) : [];
    const score = written
      ? noMove.reduce(
          (sum, own, index) => sum + Math.max(own, (repeated[index] ?? -Infinity) - PRICE.repeatedMove),
          0,
        )
      : -PRICE.emptyCell;
    add(from, NONE, null, true, score);
    addMoves(from, NONE);
    if (rank < gapParents && written && !isHopeless(from, 1)) {
      for (const missing of movesFrom(from.position, from.key, from.known).moves) {
        addMoves(from, [missing]);
        // Trying every forgotten row would take far too long. `forgottenRows` looks for them where one is likely, and
        // then at least its first move is known here. The user may know of even more moves that are not on the sheet.
        let before = [missing];
        while (from.known + before.length <= known.length && !isHopeless(from, before.length + 1)) {
          const next = before.at(-1)?.next ?? from.position;
          const seconds = movesFrom(next, positionKey(next), from.known + before.length).moves;
          for (const second of seconds) addMoves(from, [...before, second]);
          const [only] = seconds;
          if (from.known + before.length >= known.length || !only) break;
          before = [...before, only];
        }
      }
    }
  });
  return ways;
}

function castlingAfter(steps: readonly Step[]): Map<Step, readonly Castling[]> {
  const after = new Map<Step, readonly Castling[]>(steps.map((step) => [step, []]));
  for (const rights of ['KQ', 'kq']) {
    // A side castles only once, so just the clearest of its cells counts.
    let clearest: { castling: Castling; index: number } | null = null;
    for (const [index, step] of steps.entries()) {
      for (const { castling } of step) {
        if (!castling || !rights.includes(castling.right)) continue;
        if (!clearest || castling.cost > clearest.castling.cost) clearest = { castling, index };
      }
    }
    if (!clearest) continue;
    for (const step of steps.slice(0, clearest.index)) {
      after.set(step, [...(after.get(step) ?? []), clearest.castling]);
    }
  }
  return after;
}

/** Keeps the best games, one for each position. The scores stay as they are. */
function merge(ways: Ways, known: readonly string[], beam: number): Node[] {
  let limit = -Infinity;
  const kept: Node[] = [];
  /** By how many of the known moves were played, and position. */
  const nodes = new Map<number, Map<number, Node>>();
  for (const index of ways.likeliestFirst()) {
    const rank = ways.rank[index] ?? 0;
    if (rank < limit) break;
    const from = ways.from[index] as Node;
    const missing = ways.missing[index] ?? NONE;
    const move = ways.move[index] ?? null;
    const last = move ?? missing.at(-1);
    const played = Math.min(known.length, from.known + missing.length + (move ? 1 : 0));
    const key = last ? last.nextKey : from.key;
    let here = nodes.get(played);
    if (!here) nodes.set(played, (here = new Map<number, Node>()));
    const node = here.get(key);
    // Edges arrive best first, so the first one to reach a position is its best.
    if (node) node.edges.push(ways.edge(index));
    else if (kept.length < beam) {
      const edge = ways.edge(index);
      const added = { position: last ? last.next : from.position, key, known: played, best: from.best + edge.score, bestEdge: edge, edges: [edge] };
      here.set(key, added);
      kept.push(added);
      // With no room for more positions, only other ways to these matter, and unlikely ones do not.
      if (kept.length === beam) limit = rank - GIVEN_UP;
    }
  }
  return kept;
}

/**
 * Goes through the best game, comparing each move with its rivals.
 *
 * Even a wide search can drop the right game too early. When a rival turns out to lead to a
 * better one, the search runs again from there, and what comes later need not be compared. The
 * moves before it keep their doubts.
 */
function describe(
  layers: readonly Node[][],
  known: readonly string[],
  steps: readonly Step[],
  work: Shared,
  searchAgain: (known: string[]) => Found,
): Found {
  const best = layers.at(-1)?.[0];
  if (!best) return { moves: [], unused: [], score: 0 };
  const path: Edge[] = [];
  /** The positions of the best game after each step. */
  const bestGame: number[] = [];
  for (let node = best; node.bestEdge; node = node.bestEdge.from) {
    path.unshift(node.bestEdge);
    bestGame.unshift(node.key);
  }

  const moves: FoundMove[] = [];
  const unused: number[] = [];
  /** Only the first move with a better rival is tried. If that rival is "no move here", none is. */
  let isDecided = false;
  const add = (move: FoundMove) =>
    moves.push(moves.length < known.length ? { ...move, probability: 1, alternatives: [] } : move);

  for (const [index, { from, missing, move, matchesInk }] of path.entries()) {
    // What was known beforehand has no rivals.
    const isKnown = from.known + missing.length + (move ? 1 : 0) <= known.length && known.length > 0;
    const ways = isKnown ? [] : waysFrom(from, index, layers);
    missing.forEach((own, at) => {
      const before = sansOf(missing.slice(0, at));
      const options = share(
        ways.filter((way) => sansOf(way.edge.missing.slice(0, at)) === before),
        (way) => (way.missing[at] ?? way.move)?.san,
      );
      add({ ...pick(options, own.san), step: null, matchesInk: false });
    });
    if (!move) {
      unused.push(index);
      continue;
    }
    const step = steps[index] ?? [];
    const nearby = share(
      ways.filter((way) => sansOf(way.edge.missing) === sansOf(missing)),
      (way) => way.move?.san,
    );
    const { options, better } =
      from.known < known.length
        ? { options: nearby, better: null }
        : settle(
            nearby,
            (san) => merge(extend([from], step, known, work, 1, { san, missing: sansOf(missing) }), known, RIVAL_BEAM),
            steps.slice(index + 1),
            move.san,
            bestGame.slice(index + 1),
            known,
            work,
          );
    const isFirst = better !== null && !isDecided;
    if (isFirst) isDecided = true;
    if (isFirst && better !== '') {
      const ply = moves.length;
      const again = searchAgain([...moves.map(({ san }) => san), better]);
      if (again && again.score > best.best) {
        const continued = continueFrom(moves, ply, again.moves);
        return {
          ...again,
          moves: continued.map((next, at) => (at === ply ? { ...next, ...pick(options, better) } : next)),
        };
      }
    }
    const lookalikes = missing.length > 0 ? [] : lookingLike(from, step, work);
    add({ ...pick(options, move.san), step: index, matchesInk, lookalikes });
  }
  return { moves, unused, score: best.best };
}

function lookingLike({ position }: Node, step: Step, work: Shared): string[] {
  const scores = work.ink.get(step);
  if (step.length === 0 || !scores) return [];
  return legalMoves(position)
    .map((move) => ({ san: move.san, ink: (scores.get(inkKey(move)) ?? []).reduce((sum, own) => sum + own, 0) }))
    .sort((a, b) => b.ink - a.ink)
    .slice(0, MAX_LOOKALIKES)
    .map(({ san }) => san);
}

interface Way {
  readonly edge: Edge;
  /** The total likelihood of this edge and everything that may follow, as a logarithm. */
  readonly score: number;
}

/** All the ways out of one position that were still alive a few steps later. */
function waysFrom(from: Node, index: number, layers: readonly Node[][]): Way[] {
  const end = Math.min(index + LOOK_AHEAD, layers.length - 1);
  let after = new Map<Node, number>((layers[end] ?? []).map((node) => [node, 0]));
  for (let at = end; at > index; at--) {
    const before = new Map<Node, number>();
    for (const [node, rest] of after) {
      for (const edge of node.edges) {
        before.set(edge.from, addLogs(before.get(edge.from) ?? -Infinity, edge.score + rest));
      }
    }
    after = before;
  }
  return [...after].flatMap(([node, rest]) =>
    node.edges
      .filter((edge) => edge.from === from)
      .map((edge) => ({ edge, score: edge.score + rest })),
  );
}

/** The probability of each move among these ways, likeliest first. */
function share(ways: readonly Way[], sanOf: (edge: Edge) => string | undefined): Option[] {
  const top = Math.max(...ways.map(({ score }) => score));
  const weights = new Map<string, number>();
  let total = 0;
  for (const { edge, score } of ways) {
    const weight = Math.exp(score - top);
    const san = sanOf(edge) ?? '';
    weights.set(san, (weights.get(san) ?? 0) + weight);
    total += weight;
  }
  return [...weights]
    .map(([san, weight]) => ({ san, probability: weight / total }))
    .sort((a, b) => b.probability - a.probability);
}

function pick(options: readonly Option[], san: string) {
  return {
    san,
    probability: options.find((option) => option.san === san)?.probability ?? 0,
    alternatives: options
      .filter((option) => option.san !== san && option.san !== '')
      .slice(0, MAX_ALTERNATIVES),
  };
}

/** log(exp(a) + exp(b)), without overflowing. */
function addLogs(a: number, b: number): number {
  const high = Math.max(a, b);
  return high === -Infinity ? high : high + Math.log1p(Math.exp(Math.min(a, b) - high));
}
