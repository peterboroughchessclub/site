/**
 * Fits the printed grid to the lines actually visible, one crossing at a time.
 *
 * Correcting perspective assumes the paper is flat. Paper curls, so after correction
 * the lines are still a few pixels off, by different amounts in different places.
 * Each crossing is therefore moved to the line it belongs to. Where none is visible
 * (under a thumb, or outside the photo), its neighbours decide.
 */
import { lineCount, type BlockForm, type Nodes, type Point } from './layout';

/** A block of moves after perspective correction, with a margin around it. */
const MARGIN = 30;
const BLOCK_WIDTH = 360;
const ROW_HEIGHT = 36;

export function flatSize(form: BlockForm): { width: number; height: number } {
  return {
    width: BLOCK_WIDTH + 2 * MARGIN,
    height: ROW_HEIGHT * (lineCount(form) - 1) + 2 * MARGIN,
  };
}

/** Where crossing (line, column) would be if the paper were perfectly flat. */
export function flatNode(form: BlockForm, line: number, column: number): Point {
  return {
    x: MARGIN + (form.columns[column]?.at ?? 0) * BLOCK_WIDTH,
    y: MARGIN + line * ROW_HEIGHT,
  };
}

export interface SnappedGrid {
  readonly nodes: Nodes;
  /** True where every line the form prints through a crossing was found. */
  readonly seen: readonly (readonly boolean[])[];
  /** The share of printed crossings that were found, from 0 to 1. */
  readonly found: number;
}

/**
 * How far a line may be from its flat position. Rows can drift further than half a row in
 * the middle of a curled page, but never a whole one. All columns drift together where
 * the paper bends, and only a little on their own.
 */
const REACH = { bend: 40, column: 14 };
/**
 * Where someone placed the corners by hand, the first and last line stay near them. All rows look
 * alike, so only that person knows which one is the first.
 */
const PLACED: Freedom = { reach: 30, atEnds: 9, perLine: 2, farCost: 0.005 };
/**
 * In a photo taken at an angle, rows are much lower at the far end, and corners alone do not always show that. With both
 * ends held, the lines between can go further without all slipping together. So distance costs nothing here, because
 * that would make one sudden slip cheaper than a long bend.
 */
const ANGLED: Freedom = { reach: 44, atEnds: 9, perLine: 8, farCost: 0 };
/** How many more crossings must be found that way. Otherwise cells would move a little for nothing. */
const CLEARLY_MORE = 0.03;
const USUAL: Freedom = { reach: 30, atEnds: 30, perLine: 0, farCost: 0.005 };
/** The cost of a line shifting differently from the line before it, per pixel squared. */
const BEND_COST = 0.01;
const MIN_STRENGTH = 0.3;
const MAX_DISAGREEMENT = 5;

/** How far each row may be from its flat position. */
interface Freedom {
  readonly reach: number;
  /** For the first and last line, and how much more for each line further from them. */
  readonly atEnds: number;
  readonly perLine: number;
  /** The cost of each pixel, so that not all lines slip together. */
  readonly farCost: number;
}

interface Shift {
  readonly by: number;
  readonly found: boolean;
}

/**
 * @param horizontal pixels belonging to horizontal rules, the size of `flatSize`, 0 to 255
 * @param vertical the same for vertical rules
 * @param placed whether someone placed the corners by hand
 */
export function snapGrid(
  form: BlockForm,
  horizontal: Uint8Array,
  vertical: Uint8Array,
  placed = false,
): SnappedGrid {
  if (!placed) return snapWith(USUAL, form, horizontal, vertical);
  const [near, far] = [PLACED, ANGLED].map((freedom) => snapWith(freedom, form, horizontal, vertical)) as [SnappedGrid, SnappedGrid];
  return far.found > near.found + CLEARLY_MORE ? far : near;
}

function snapWith(
  { reach, atEnds, perLine, farCost }: Freedom,
  form: BlockForm,
  horizontal: Uint8Array,
  vertical: Uint8Array,
): SnappedGrid {
  const { width, height } = flatSize(form);
  const across: Rules = { pixels: horizontal, toNext: width, along: 1 };
  const down: Rules = { pixels: vertical, toNext: 1, along: width };
  const right = width - MARGIN;
  const bottom = height - MARGIN;

  // Each list follows one column from top to bottom.
  const lines = Array.from({ length: lineCount(form) }, (_, line) => line);
  const printed = lines.slice(form.firstRule);
  const limits = printed.map((line) => atEnds + perLine * Math.min(line, lines.length - 1 - line));
  const columnsY = form.columns.map((_, column) =>
    followLines(
      printed.map((line) => {
        const { x, y } = flatNode(form, line, column);
        const search = { expected: y, from: Math.max(x - 40, MARGIN), to: Math.min(x + 40, right) };
        return contrastAt(search, across, reach);
      }),
      reach,
      limits,
      farCost,
    ),
  );

  const verticalAt = (line: number, column: number, bend: number, reach: number) => {
    const { x, y } = flatNode(form, line, column);
    const search = { expected: x + bend, from: Math.max(y - 30, MARGIN), to: Math.min(y + 30, bottom) };
    return contrastAt(search, down, reach);
  };
  // Looking this far, one column could be taken for the next. But they are not evenly
  // spaced, so only the right shift puts a line under all of them.
  const ruledColumns = form.columns.flatMap(({ ruled }, column) => (ruled ? [column] : []));
  const bends = followLines(
    lines.map((line) => {
      const each = ruledColumns.map((column) => verticalAt(line, column, 0, REACH.bend));
      return (each[0] ?? []).map(
        (_, index) => each.reduce((sum, contrast) => sum + (contrast[index] ?? 0), 0) / each.length,
      );
    }),
    REACH.bend,
  ).map(({ by }) => by);
  const columnsX = form.columns.map(({ ruled }, column) =>
    followLines(
      (ruled ? lines : []).map((line) => verticalAt(line, column, bends[line] ?? 0, REACH.column)),
      REACH.column,
    ).map(({ by, found }, line) => ({ by: by + (bends[line] ?? 0), found })),
  );
  // Boundaries that are not printed take their position from their neighbours.
  const grid = <T,>(make: (line: number, column: number) => T): T[][] =>
    lines.map((line) => form.columns.map((_, column) => make(line, column)));
  const missing: Shift = { by: 0, found: false };
  const shiftsY = smooth(grid((line, column) => columnsY[column]?.[line - form.firstRule] ?? missing));
  const shiftsX = smooth(grid((line, column) => columnsX[column]?.[line] ?? missing));

  const seen = grid(
    (line, column) =>
      (shiftsX[line]?.[column]?.found || !form.columns[column]?.ruled) &&
      (shiftsY[line]?.[column]?.found ?? false),
  );
  const nodes = grid((line, column) => {
    const { x, y } = flatNode(form, line, column);
    return {
      x: x + (shiftsX[line]?.[column]?.by ?? 0),
      y: y + (shiftsY[line]?.[column]?.by ?? 0),
    };
  });
  const flags = seen.slice(form.firstRule).flat();
  return { nodes, seen, found: flags.filter(Boolean).length / flags.length };
}

interface Search {
  /** Where the line would be on flat paper. */
  readonly expected: number;
  /** The stretch of the line to look at. */
  readonly from: number;
  readonly to: number;
}

/** The pixels of rules in one direction. */
interface Rules {
  readonly pixels: Uint8Array;
  /** From a pixel to the one beside it, across the rules, and to the next one along them. */
  readonly toNext: number;
  readonly along: number;
}

/**
 * Finds the best shift for each crossing down a column, considering all of them together.
 * `contrasts` says, for each line, how much each shift looks like it.
 *
 * All rows look alike, so taking the nearest line for each one alone can slip by a whole
 * row where the paper curves. A slip needs a sudden jump, though, and paper bends
 * gradually. This finds the sequence with the most line under it and the least bending.
 *
 * `limits` says how far each line may shift, if that is less than `reach`.
 *
 * The method is dynamic programming: the best sequence ending at a given shift extends
 * the best sequence ending at some shift of the previous line, so only those are kept.
 */
function followLines(
  contrasts: readonly (readonly number[])[],
  reach: number,
  limits: readonly number[] = [],
  farCost = USUAL.farCost,
): Shift[] {
  const shifts = shiftsWithin(reach);
  let totals = shifts.map(() => 0);
  const cameFrom = contrasts.map((contrast, line) => {
    const previous = totals;
    const choices = shifts.map((shift) => {
      if (line === 0) return 0;
      let best = 0;
      let bestTotal = -Infinity;
      for (let index = 0; index < shifts.length; index++) {
        const bend = shift - (shifts[index] as number);
        const total = (previous[index] as number) - BEND_COST * bend * bend;
        if (total > bestTotal) {
          bestTotal = total;
          best = index;
        }
      }
      return best;
    });
    totals = shifts.map((shift, index) => {
      if (Math.abs(shift) > (limits[line] ?? reach)) return -Infinity;
      const from = choices[index] ?? 0;
      const bend = line === 0 ? 0 : BEND_COST * (shift - (shifts[from] ?? 0)) ** 2;
      const before = line === 0 ? 0 : (previous[from] ?? 0);
      return before - bend + (contrast[index] ?? 0) - Math.abs(shift) * farCost;
    });
    return choices;
  });

  // The best ending is known, so walk back through the choices that led to it.
  let index = totals.indexOf(Math.max(...totals));
  const result: Shift[] = [];
  for (let line = contrasts.length - 1; line >= 0; line--) {
    const found = (contrasts[line]?.[index] ?? 0) >= MIN_STRENGTH;
    result.unshift({ by: shifts[index] ?? 0, found });
    index = cameFrom[line]?.[index] ?? 0;
  }
  return result;
}

function shiftsWithin(reach: number): number[] {
  return Array.from({ length: 2 * reach + 1 }, (_, index) => index - reach);
}

/** How far from a rule there should be none. */
const BESIDE = 5;

/**
 * How much like a thin line each shifted position looks, from 0 to 1. This looks at millions of
 * pixels for one photo, hence the plain loops.
 */
function contrastAt({ expected, from, to }: Search, { pixels, toNext, along }: Rules, reach: number): number[] {
  const first = Math.round(expected) - reach - BESIDE;
  const start = Math.round(from);
  const strengths = Array.from({ length: 2 * (reach + BESIDE) + 1 }, (_, index) => {
    let sum = 0;
    for (let at = start; at < to; at++) {
      const pixel = (first + index) * toNext + at * along;
      // Three pixels deep, because a slightly tilted line crosses several.
      sum += Math.max(pixels[pixel - toNext] ?? 0, pixels[pixel] ?? 0, pixels[pixel + toNext] ?? 0);
    }
    return sum / ((to - from) * 255);
  });
  return shiftsWithin(reach).map((_, shift) => {
    // A rule is thin: strong here, weak a few pixels away. The solid black header
    // is strong everywhere, and this difference cancels it out.
    const around = ((strengths[shift] ?? 0) + (strengths[shift + 2 * BESIDE] ?? 0)) / 2;
    return Math.max(0, (strengths[shift + BESIDE] ?? 0) - around);
  });
}

/** Neighbouring crossings shift by similar amounts, so any that disagree are corrected. */
function smooth(shifts: Shift[][]): Shift[][] {
  return shifts.map((row, line) =>
    row.map((shift, column) => {
      const near: { by: number; weight: number }[] = [];
      shifts.forEach((otherRow, otherLine) =>
        otherRow.forEach((other, otherColumn) => {
          const distance = Math.hypot(otherLine - line, (otherColumn - column) * 1.5);
          if (other.found && distance > 0) near.push({ by: other.by, weight: distance ** -3 });
        }),
      );
      const expected = weightedMedian(near);
      if (expected === null) return shift;
      const agrees = shift.found && Math.abs(shift.by - expected) <= MAX_DISAGREEMENT;
      return agrees ? shift : { by: expected, found: false };
    }),
  );
}

/** Unlike an average, a median is not dragged off by one wild value. */
function weightedMedian(values: { by: number; weight: number }[]): number | null {
  const sorted = values.sort((a, b) => a.by - b.by);
  const half = sorted.reduce((sum, { weight }) => sum + weight, 0) / 2;
  let running = 0;
  for (const { by, weight } of sorted) {
    running += weight;
    if (running >= half) return by;
  }
  return null;
}
