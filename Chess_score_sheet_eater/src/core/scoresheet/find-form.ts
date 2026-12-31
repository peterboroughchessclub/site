/**
 * Works out how a printed form is laid out, from nothing but the lines in a photo.
 *
 * All score sheets have one thing in common: a tall stack of evenly spaced horizontal rules,
 * with vertical ones between White's and Black's moves. So this looks for such stacks, then
 * for the vertical rules in each. The widest columns hold the moves; numbers and clock times
 * need less room. The result is a first estimate, which `snap-grid.ts` then makes exact.
 */
import {
  MOST_BLOCKS,
  MOST_ROWS,
  otherForm,
  type BlockForm,
  type Column,
  type Form,
  type Point,
  type Quad,
} from './layout';
import { applyTransform, fitTransform } from './perspective';

/** Black and white pictures of one size, 0 or 255. */
interface LinePictures {
  readonly width: number;
  readonly height: number;
  /** Only long horizontal strokes, and only long vertical ones. */
  readonly horizontal: Uint8Array;
  readonly vertical: Uint8Array;
  /** Everything dark. */
  readonly ink: Uint8Array;
}

interface FoundForm {
  readonly form: Form;
  /** Around the moves of each block, in pixels. */
  readonly corners: readonly Quad[];
}

/** A rule in the photo, from left to right. */
interface Rule {
  readonly from: Point;
  readonly to: Point;
}

/** Rules below each other that belong together. Those that could not be seen are filled in. */
interface Stack {
  rules: Rule[];
  /** Something above it has the same width, but not the same height: a header. */
  headed: boolean;
}

/** Of the width of the photo. Shorter strokes are more likely writing. */
const SHORTEST_RULE = 0.09;
const FEWEST_ROWS = 8;
/** How much of a rule must be there to believe in it, when its place is known already. */
const SUPPORT = 0.4;
/** Samples across a stack, to find the vertical rules. */
const ACROSS = 600;
/** Compared to the widest column. Clock times and numbers are narrower. */
const WIDE = 0.6;
/** More of the rule between White and Black than this speaks for a row of moves. */
const DIVIDED = 0.45;
/** A row with this many upright lines belongs to a printed chessboard. Handwriting has fewer. */
const DIAGRAM = 4;

export function findForm(pictures: LinePictures): FoundForm | null {
  const tables = findStacks(pictures).flatMap((stack) => {
    const table = describe(stack, pictures);
    return table ? [table] : [];
  });
  const set = belongingTogether(tables);
  if (set.length === 0) return null;
  align(set, pictures);
  const found = toForm(withHidden(sameColumns(set), pictures), pictures);
  // Something was misunderstood, and a grid without room for moves cannot be fitted.
  return found.form.blocks.every(({ rows }) => rows >= FEWEST_ROWS / 2) ? found : null;
}

// --- Horizontal rules

function findStacks(pictures: LinePictures): Stack[] {
  const shortest = pictures.width * SHORTEST_RULE;
  const left = new Set(findRules(pictures).filter((rule) => length(rule) >= shortest));
  const stacks: Stack[] = [];
  for (const seed of [...left].sort((a, b) => length(b) - length(a))) {
    if (!left.has(seed)) continue;
    const members = [
      ...follow(seed, left, -1, pictures.height).reverse(),
      seed,
      ...follow(seed, left, 1, pictures.height),
    ];
    members.forEach((rule) => left.delete(rule));
    const stack = evenlySpaced(members);
    if (!stack) continue;
    straighten(stack);
    extend(stack, pictures);
    if (stack.rules.length > FEWEST_ROWS) stacks.push(stack);
  }
  return stacks;
}

/** The connected parts of the picture that are long and thin. */
function findRules({ width, height, horizontal }: LinePictures): Rule[] {
  const seen = new Uint8Array(horizontal.length);
  const rules: Rule[] = [];
  const queue: number[] = [];
  for (let start = 0; start < horizontal.length; start++) {
    if (!horizontal[start] || seen[start]) continue;
    seen[start] = 1;
    queue.length = 0;
    queue.push(start);
    let [left, right] = [width, 0];
    for (let at = 0; at < queue.length; at++) {
      const pixel = queue[at] ?? 0;
      const x = pixel % width;
      const y = (pixel - x) / width;
      left = Math.min(left, x);
      right = Math.max(right, x);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const next = (y + dy) * width + x + dx;
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
          if (!horizontal[next] || seen[next]) continue;
          seen[next] = 1;
          queue.push(next);
        }
      }
    }
    const long = right - left + 1;
    // A solid header or a shadow is thick.
    if (long < 25 || queue.length / long > 10) continue;
    const end = Math.max(6, long * 0.05);
    const heightNear = (isNear: (x: number) => boolean) => {
      const own = queue.filter((pixel) => isNear(pixel % width));
      return own.reduce((sum, pixel) => sum + Math.floor(pixel / width), 0) / Math.max(1, own.length);
    };
    rules.push({
      from: { x: left, y: heightNear((x) => x < left + end) },
      to: { x: right, y: heightNear((x) => x > right - end) },
    });
  }
  return joinPieces(rules);
}

/** A rule can be broken by a fold. The space between two blocks is wider than this. */
function joinPieces(rules: Rule[]): Rule[] {
  const joined: Rule[] = [];
  for (const rule of rules.sort((a, b) => a.from.x - b.from.x)) {
    const index = joined.findIndex(
      ({ to }) => Math.abs(rule.from.x - to.x) <= 5 && Math.abs(rule.from.y - to.y) <= 3,
    );
    const before = joined[index];
    if (before) joined[index] = { from: before.from, to: rule.to };
    else joined.push(rule);
  }
  return joined;
}

/** The next rules up or down that begin and end at about the same places. */
function follow(seed: Rule, rules: ReadonlySet<Rule>, direction: 1 | -1, height: number): Rule[] {
  const chain: Rule[] = [];
  let last = seed;
  for (;;) {
    let next: Rule | null = null;
    let nearest = height * 0.12;
    for (const rule of rules) {
      const down = (middle(rule) - heightAt(last, (rule.from.x + rule.to.x) / 2)) * direction;
      if (rule === last || down < 5 || down >= nearest) continue;
      const slack = 0.06 * length(last) + 0.12 * down;
      if (Math.abs(rule.from.x - last.from.x) > slack || Math.abs(rule.to.x - last.to.x) > slack) continue;
      next = rule;
      nearest = down;
    }
    if (!next) return chain;
    chain.push(next);
    last = next;
  }
}

/** Rules at one distance from each other, with the row that each one is below. */
interface Run {
  readonly part: readonly { readonly rule: Rule; readonly at: number }[];
  readonly headed: boolean;
  /** How far the gaps are from whole rows, on average. */
  readonly misfit: number;
}

/**
 * Numbers the rules, keeps the longest evenly spaced part, and fills in what is missing. Rows further from the camera are
 * closer together, so where several rules in a row are hidden, their number depends on the rows counted before. Hence it
 * counts from both ends: where most rules are seen, the distance is known by the time it reaches a gap.
 */
function evenlySpaced(members: readonly Rule[]): Stack | null {
  if (members.length < 6) return null;
  const down = countRows(members, 1);
  const up = countRows(members.toReversed(), -1);
  const isUp = up.part.length > down.part.length || (up.part.length === down.part.length && up.misfit < down.misfit);
  const last = up.part.at(-1)?.at ?? 0;
  const best = isUp ? up.part.map(({ rule, at }) => ({ rule, at: last - at })).reverse() : down.part;
  if (best.length < 6) return null;

  const rules: Rule[] = [];
  best.forEach(({ rule, at }, index) => {
    const before = best[index - 1];
    if (before) {
      for (let row = before.at + 1; row < at; row++) {
        rules.push(between(before.rule, rule, (row - before.at) / (at - before.at)));
      }
    }
    rules.push(rule);
  });
  // Only on the way down is it clear what stands above.
  return { rules, headed: down.headed };
}

function countRows(members: readonly Rule[], direction: 1 | -1): Run {
  const gapOf = (from: Rule, to: Rule) => (middle(to) - middle(from)) * direction;
  const usual = median(members.slice(1).map((rule, index) => gapOf(members[index] ?? rule, rule)));
  let best: Run = { part: [], headed: false, misfit: 0 };
  let part: { rule: Rule; at: number }[] = [];
  let headed = false;
  let pitch = usual;
  let misfit = 0;
  for (const rule of members) {
    const before = part.at(-1);
    if (before) {
      const gap = gapOf(before.rule, rule);
      // Double lines, or a stroke of writing just beside one.
      if (gap < pitch * 0.4) continue;
      const rows = Math.round(gap / pitch);
      const off = Math.abs(gap / pitch - rows);
      if (off > 0.27 * Math.sqrt(rows) || rows > 5) {
        // The rules before this one stand at another distance.
        headed = gap < pitch * 2.5 && part.length <= 3;
        part = [];
        pitch = usual;
        misfit = 0;
      } else {
        // Rows further from the camera are closer together.
        pitch = pitch * 0.7 + (gap / rows) * 0.3;
        misfit += off;
        part.push({ rule, at: before.at + rows });
      }
    }
    if (part.length === 0) part.push({ rule, at: 0 });
    if (part.length > best.part.length) best = { part: [...part], headed, misfit: misfit / part.length };
  }
  return best;
}

/** Where writing covers the end of a rule it seems shorter, so each end is held against those near it. */
function straighten(stack: Stack): void {
  const end = (side: 'from' | 'to', row: number) => {
    const steps = [-4, -3, -2, -1, 1, 2, 3, 4].flatMap((step) => {
      const [near, other] = [stack.rules[row + step], stack.rules[row - step]];
      return near && other ? [(near[side].x + other[side].x) / 2] : [];
    });
    const own = (stack.rules[row] as Rule)[side].x;
    if (steps.length < 4) {
      const near = stack.rules.slice(Math.max(0, row - 3), row + 4).map((rule) => rule[side].x);
      return Math.abs(own - median(near)) > 12 ? median(near) : own;
    }
    return Math.abs(own - median(steps)) > 4 ? median(steps) : own;
  };
  stack.rules = stack.rules.map((rule, row) => {
    const [left, right] = [end('from', row), end('to', row)];
    return { from: { x: left, y: heightAt(rule, left) }, to: { x: right, y: heightAt(rule, right) } };
  });
}

/** Adds rules above and below of which only parts can be seen. */
function extend(stack: Stack, pictures: LinePictures): void {
  for (const direction of [-1, 1] as const) {
    while (stack.rules.length <= MOST_ROWS && !(direction === -1 && stack.headed)) {
      const next = nearby(beyond(stack.rules, direction), pictures);
      if (next.support < SUPPORT) break;
      insert(stack, next.rule, direction);
    }
  }
}

/** Where the next rule must be. The last few set the distance, since single ones waver. */
function beyond(rules: readonly Rule[], direction: 1 | -1): Rule {
  const last = (direction === 1 ? rules.at(-1) : rules[0]) as Rule;
  const steps = Math.min(4, rules.length - 1);
  const earlier = (direction === 1 ? rules.at(-1 - steps) : rules[steps]) as Rule;
  return between(earlier, last, (steps + 1) / steps);
}

function insert(stack: Stack, rule: Rule, direction: 1 | -1): void {
  if (direction === 1) stack.rules.push(rule);
  else stack.rules.unshift(rule);
}

/** Moves a rule a few pixels up or down to where most of it is seen. */
function nearby(rule: Rule, { width, height, horizontal }: LinePictures): { rule: Rule; support: number } {
  let best = { rule, support: -1 };
  for (let left = -6; left <= 6; left += 2) {
    for (let right = -6; right <= 6; right += 2) {
      const moved = {
        from: { x: rule.from.x, y: rule.from.y + left },
        to: { x: rule.to.x, y: rule.to.y + right },
      };
      let hits = 0;
      for (let step = 0; step < 60; step++) {
        const { x, y } = along(moved, (step + 0.5) / 60);
        const [column, row] = [Math.round(x), Math.round(y)];
        if (column < 0 || column >= width || row < 1 || row >= height - 1) continue;
        const pixel = row * width + column;
        if (horizontal[pixel] || horizontal[pixel - width] || horizontal[pixel + width]) hits += 1;
      }
      const support = hits / 60 - (Math.abs(left) + Math.abs(right)) * 0.002;
      if (support > best.support) best = { rule: moved, support };
    }
  }
  return best;
}

// --- Vertical rules

/** A stack and its columns. One table can hold several blocks of moves side by side. */
interface Table extends Stack {
  readonly columns: readonly Column[];
  /** The boundaries on the left of White's columns, and of Black's. */
  readonly pairs: readonly { readonly white: number; readonly black: number }[];
  /** How much of its vertical rules is there, from 0 to 1. Strokes of writing leave gaps. */
  readonly clarity: number;
}

function describe(stack: Stack, pictures: LinePictures): Table | null {
  const rows = stack.rules.length - 1;
  const bands = Array.from({ length: 5 }, (_, band) => {
    const from = Math.floor((band * rows) / 5);
    return coverage(stack.rules.slice(from, Math.floor(((band + 1) * rows) / 5) + 1), pictures);
  });
  // Where paper curls, a rule wanders a little from band to band.
  const pixel = ACROSS / length(stack.rules[rows >> 1] as Rule);
  const reach = Math.ceil(2 * pixel);
  const total = Array.from({ length: ACROSS + 1 }, (_, at) => {
    const best = bands.map((band) => Math.max(...band.slice(Math.max(0, at - reach), at + reach + 1)));
    return best.reduce((sum, value) => sum + value, 0) / best.length;
  });
  const sharp = total.map((value, at) => value + bands.reduce((sum, band) => sum + (band[at] ?? 0), 0) / 5);

  const peaks: number[] = [];
  const order = total.flatMap((value, at) => (value >= 0.5 ? [at] : []));
  for (const at of order.sort((a, b) => (sharp[b] ?? 0) - (sharp[a] ?? 0))) {
    if (peaks.every((peak) => Math.abs(peak - at) > Math.max(ACROSS * 0.02, 13 * pixel))) peaks.push(at);
  }
  const inside = peaks
    .map((at) => at / ACROSS)
    .filter((at) => at > 0.03 && at < 0.97)
    .sort((a, b) => a - b);
  const isRuled = (side: number) => peaks.some((peak) => Math.abs(peak / ACROSS - side) <= 0.03);
  const columns = [
    { at: 0, ruled: isRuled(0) },
    ...inside.map((at) => ({ at, ruled: true })),
    { at: 1, ruled: isRuled(1) },
  ];

  const widths = columns.slice(1).map(({ at }, index) => at - (columns[index]?.at ?? 0));
  const widest = Math.max(...widths);
  const wide = widths.flatMap((width, index) => (width >= widest * WIDE ? [index] : []));
  const pairs: { white: number; black: number }[] = [];
  for (let index = 0; index + 1 < wide.length; index += 2) {
    pairs.push({ white: wide[index] ?? 0, black: wide[index + 1] ?? 0 });
  }
  // Without a rule between White and Black, it could be any lined paper.
  const seen = inside.map((at) => total[Math.round(at * ACROSS)] ?? 0);
  const clarity = seen.reduce((sum, value) => sum + value, 0) / Math.max(1, seen.length);
  return pairs.length > 0 ? { ...stack, columns, pairs, clarity } : null;
}

/** For each place across some rows, how much of the way down there is a vertical stroke. */
function coverage(rules: readonly Rule[], { width, height, vertical }: LinePictures): number[] {
  const hits = new Array<number>(ACROSS + 1).fill(0);
  let steps = 0;
  rules.slice(1).forEach((lower, index) => {
    const upper = rules[index] ?? lower;
    for (let step = 0; step < 6; step++) {
      const level = between(upper, lower, (step + 0.5) / 6);
      steps += 1;
      for (let at = 0; at <= ACROSS; at++) {
        const { x, y } = along(level, at / ACROSS);
        const [column, row] = [Math.round(x), Math.round(y)];
        if (column < 2 || column >= width - 2 || row < 0 || row >= height) continue;
        const pixel = row * width + column;
        for (let near = -1; near <= 1; near++) {
          if (!vertical[pixel + near]) continue;
          hits[at] = (hits[at] ?? 0) + 1;
          break;
        }
      }
    }
  });
  return hits.map((count) => count / Math.max(1, steps));
}

const coverageByRow = (rules: readonly Rule[], pictures: LinePictures) =>
  rules.slice(1).map((lower, row) => coverage([rules[row] ?? lower, lower], pictures));

/**
 * The row from which a chessboard is printed below the last block, or the number of rows. Its middle looks like the rule
 * between White and Black, but it has many more upright lines.
 */
function diagramBelow(table: Table | undefined, pictures: LinePictures): number {
  const pair = table?.pairs.at(-1);
  if (!table || !pair) return 0;
  const [from, to] = [table.columns[pair.white]?.at ?? 0, table.columns[pair.black + 1]?.at ?? 1];
  const rows = coverageByRow(table.rules, pictures).map((row) => {
    let count = 0;
    let last = -Infinity;
    row.forEach((share, index) => {
      const at = index / ACROSS;
      const isRule = table.columns.some((column) => Math.abs(column.at - at) < 0.04 * (to - from));
      if (share < 0.7 || at < from || at > to || isRule || at - last < 0.05 * (to - from)) return;
      count += 1;
      last = at;
    });
    return count >= DIAGRAM;
  });
  // Nearly all rows from there on, because crowded handwriting can look like it in a few.
  const start = rows.findIndex((isDiagram, row) => {
    const rest = rows.slice(row);
    return isDiagram && rest.filter(Boolean).length >= rest.length * 0.75;
  });
  return start < 0 ? rows.length : start;
}

// --- All blocks together

const area = ({ rules }: Table) => rules.length * length(rules[rules.length >> 1] as Rule);
const pitchOf = ({ rules }: Stack) =>
  (middle(rules.at(-1) as Rule) - middle(rules[0] as Rule)) / (rules.length - 1);

/** The largest table, and those like it at its sides, from left to right. */
function belongingTogether(tables: readonly Table[]): Table[] {
  const largest = [...tables].sort((a, b) => area(b) - area(a))[0];
  if (!largest) return [];
  const width = (table: Table) => length(table.rules[table.rules.length >> 1] as Rule) / table.pairs.length;
  const set = [largest];
  for (const table of [...tables].sort((a, b) => area(b) - area(a))) {
    const isLike =
      ratio(pitchOf(table), pitchOf(largest)) > 0.75 &&
      ratio(width(table), width(largest)) > 0.65 &&
      set.every((other) => isBeside(table, other));
    if (isLike) set.push(table);
  }
  return set.sort((a, b) => (a.rules[0]?.from.x ?? 0) - (b.rules[0]?.from.x ?? 0));
}

function isBeside(a: Table, b: Table): boolean {
  const [top, bottom] = [
    Math.max(middle(a.rules[0] as Rule), middle(b.rules[0] as Rule)),
    Math.min(middle(a.rules.at(-1) as Rule), middle(b.rules.at(-1) as Rule)),
  ];
  const shorter = Math.min(a.rules.length * pitchOf(a), b.rules.length * pitchOf(b));
  if (bottom - top < shorter * 0.5) return false;
  const at = (top + bottom) / 2;
  const nearest = ({ rules }: Table) =>
    rules.reduce((best, rule) => (Math.abs(middle(rule) - at) < Math.abs(middle(best) - at) ? rule : best));
  const [one, two] = [nearest(a), nearest(b)];
  const slack = 0.05 * length(one);
  return one.to.x < two.from.x + slack || two.to.x < one.from.x + slack;
}

/** Blocks side by side start at the same row, even if writing hides the first rules of one. */
function align(set: readonly Table[], pictures: LinePictures): void {
  // How many rows each starts below the first.
  const starts = [0];
  set.slice(1).forEach((table, index) => {
    const before = set[index] as Table;
    const offsets = before.rules.flatMap((rule, row) => {
      const next = table.rules.findIndex((other) => {
        const y = heightAt(rule, (rule.to.x + other.from.x) / 2);
        const own = heightAt(other, (rule.to.x + other.from.x) / 2);
        return Math.abs(own - y) < pitchOf(table) / 2;
      });
      return next < 0 ? [] : [row - next];
    });
    starts.push((starts[index] ?? 0) + (offsets.length > 0 ? median(offsets) : 0));
  });
  const first = Math.min(...starts);
  set.forEach((table, index) => {
    for (let missing = Math.round((starts[index] ?? 0) - first); missing > 0; missing--) {
      insert(table, nearby(beyond(table.rules, -1), pictures).rule, -1);
    }
  });
  // At the bottom the last block is often shorter, but only by a good deal.
  const longest = Math.max(...set.map(({ rules }) => rules.length));
  for (const table of set) {
    if (longest - table.rules.length > 2) continue;
    while (table.rules.length < longest) insert(table, nearby(beyond(table.rules, 1), pictures).rule, 1);
  }
}

/**
 * Writing can hide so many rules of a block that it is not found. But rules run on across the
 * paper, so those of the block beside it say where to look.
 */
function withHidden(set: readonly Table[], pictures: LinePictures): readonly Table[] {
  const known = set.slice(1).flatMap((table, index) => {
    const before = set[index] as Table;
    const row = Math.min(table.rules.length, before.rules.length) >> 1;
    const [a, b] = [before.rules[row], table.rules[row]];
    return a && b ? [(b.from.x - a.to.x) / length(a)] : [];
  });
  // Measured on sheets: at most 0.2 beside the last block, and 0.5 where a block was hidden by writing.
  const gaps = known.length > 0 ? known : [0.03, 0.08, 0.13, 0.18, 0.23];
  let all = [...set];
  for (const side of [-1, 1] as const) {
    while (all.length < MOST_BLOCKS) {
      const last = (side === 1 ? all.at(-1) : all[0]) as Table;
      const found = gaps
        .map((gap) => hiddenBeside(last, side, gap, pictures))
        .sort((a, b) => b.support - a.support)[0];
      if (!found || found.support < (known.length > 0 ? 0.42 : 0.9)) break;
      all = side === 1 ? [...all, found.table] : [found.table, ...all];
    }
  }
  return all;
}

function hiddenBeside(table: Table, side: 1 | -1, gap: number, pictures: LinePictures) {
  const { rules } = table;
  const pitch = pitchOf(table);
  // The paper may bend at the space between, so each rule can end higher or lower than expected.
  const offsets = Array.from({ length: 31 }, (_, index) => ((index - 15) / 15) * pitch * 1.4);
  const straight = rules.map((rule): Rule => {
    const [near, far] = side === 1 ? [1 + gap, 2 + gap] : [-gap, -1 - gap];
    return { from: along(rule, near), to: along(rule, far) };
  });
  const bent = (rule: Rule, offset: number): Rule => ({ from: rule.from, to: { ...rule.to, y: rule.to.y + offset } });
  const supports = straight.map((rule) => offsets.map((offset) => seenShare(bent(rule, offset), pictures.horizontal, pictures)));
  // The sequence with the most of its rules seen, and the least change from one to the next.
  let totals = offsets.map(() => 0);
  const cameFrom = supports.map((row) => {
    const before = totals;
    const choices = offsets.map((_, index) => {
      let best = index;
      for (let near = index - 3; near <= index + 3; near++) {
        const cost = (at: number) => (before[at] ?? -Infinity) - 0.02 * (at - index) ** 2;
        if (cost(near) > cost(best)) best = near;
      }
      return best;
    });
    totals = offsets.map((_, index) => {
      const from = choices[index] ?? index;
      return (before[from] ?? 0) - 0.02 * (from - index) ** 2 + (row[index] ?? 0);
    });
    return choices;
  });
  let at = totals.indexOf(Math.max(...totals));
  const chosen: Rule[] = [];
  let sum = 0;
  for (let row = straight.length - 1; row >= 0; row--) {
    sum += supports[row]?.[at] ?? 0;
    const rule = bent(straight[row] as Rule, offsets[at] ?? 0);
    chosen.unshift(side === 1 ? rule : { from: rule.to, to: rule.from });
    at = cameFrom[row]?.[at] ?? at;
  }
  const pair = table.pairs[0];
  const centre = Math.round((table.columns[(pair?.white ?? 0) + 1]?.at ?? 0.5) * ACROSS);
  const divided = Math.max(...coverage(chosen, pictures).slice(Math.max(0, centre - 25), centre + 26));
  return { table: { ...table, rules: chosen }, support: sum / straight.length + divided };
}

/** The part of a line that is dark. What lies outside the photo is not. */
function seenShare(rule: Rule, picture: Uint8Array, { width, height }: LinePictures): number {
  let hits = 0;
  for (let step = 0; step < 40; step++) {
    const { x, y } = along(rule, (step + 0.5) / 40);
    const [column, row] = [Math.round(x), Math.round(y)];
    if (column < 0 || column >= width || row < 1 || row >= height - 1) continue;
    const pixel = row * width + column;
    if (picture[pixel] || picture[pixel - width] || picture[pixel + width]) hits += 1;
  }
  return hits / 40;
}

/**
 * Blocks side by side are printed alike. Where writing stands in the same place in many rows, its
 * strokes pass for a vertical rule, so a block that differs from the others takes their columns.
 */
function sameColumns(set: readonly Table[]): Table[] {
  const isAlike = (a: Table, b: Table) =>
    a.columns.length === b.columns.length &&
    a.columns.every(({ at }, index) => Math.abs(at - (b.columns[index]?.at ?? 0)) < 0.05);
  const votes = (table: Table) => set.filter((other) => isAlike(table, other)).length + table.clarity;
  const model = set.reduce((best, table) => (votes(table) > votes(best) ? table : best));
  const width = ({ rules }: Table) => length(rules[rules.length >> 1] as Rule);
  return set.map((table) => {
    const isComparable = table.pairs.length === model.pairs.length && ratio(width(table), width(model)) > 0.85;
    if (!isComparable || isAlike(table, model)) return table;
    const columns = model.columns.map((column) => {
      const own = table.columns.filter(({ at }) => Math.abs(at - column.at) < 0.04);
      const nearest = own.sort((a, b) => Math.abs(a.at - column.at) - Math.abs(b.at - column.at))[0];
      return { at: nearest?.at ?? column.at, ruled: column.ruled };
    });
    return { ...table, columns, pairs: model.pairs };
  });
}

/**
 * All blocks have the same rows, except that the last one can be shorter. The rule between White
 * and Black runs beside rows for moves only, so together the blocks show where those begin and end,
 * even if more rules were found in the header or below.
 */
function sameRows(set: readonly Table[], pictures: LinePictures): { tables: Table[]; lasts: number[] } {
  const blocks = set.flatMap((table) => table.pairs.map(({ white }) => ({ table, centre: table.columns[white + 1]?.at ?? 0.5 })));
  const divided = blocks.map(({ table, centre }) => {
    const rows = coverageByRow(table.rules, pictures);
    // The rule can lean or bend, so it is followed from the middle row up and down.
    const reach = Math.ceil((4 * ACROSS) / length(table.rules[rows.length >> 1] as Rule));
    const seen = rows.map(() => 0);
    for (const direction of [1, -1] as const) {
      let at = Math.round(centre * ACROSS);
      for (let row = rows.length >> 1; row >= 0 && row < rows.length; row += direction) {
        const own = rows[row] ?? [];
        let best = at;
        for (let near = at - reach; near <= at + reach; near++) if ((own[near] ?? 0) > (own[best] ?? 0)) best = near;
        seen[row] = own[best] ?? 0;
        if ((own[best] ?? 0) > 0.6) at = best;
      }
    }
    return seen.map((share) => share - DIVIDED);
  });
  /** Where writing covers a block, its strokes pass for the rule, so the emptier ones say more. */
  const trust = (own: readonly number[]) => (own.filter((value) => value > 0.9 - DIVIDED).length / own.length) ** 2 + 0.01;
  /** How far to go from one row in one direction, to have the most of the rule and the fewest rows without it. */
  const reachFrom = (start: number, direction: 1 | -1, voters: readonly (readonly number[])[]) => {
    // At the top, writing can hide the rule in one block. Below the moves, printed words can pass for
    // it, so there all blocks that show it well must agree.
    const clearest = Math.max(...voters.map(trust));
    const heard = voters.filter((own) => trust(own) >= clearest * 0.6);
    let best = { row: start, sum: 0 };
    let sum = 0;
    for (let row = start; row >= 0 && voters.some((own) => row < own.length); row += direction) {
      sum +=
        direction === 1
          ? Math.min(...heard.map((own) => own[row] ?? -DIVIDED))
          : voters.reduce((all, own) => all + (own[row] ?? -DIVIDED) * trust(own), 0);
      if (sum >= best.sum) best = { row, sum };
    }
    return best.row;
  };
  const full = blocks.length > 1 ? divided.slice(0, -1) : divided;
  const inside = Math.max(...full.map((own) => own.length)) >> 2;
  // All begin at the same row, but the last one says nothing about where the others end.
  const best = { from: reachFrom(inside, -1, divided), to: reachFrom(inside, 1, full) + 1 };
  const count = best.to - best.from;

  const own = (divided.at(-1) ?? []).slice(0, diagramBelow(set.at(-1), pictures)).slice(best.from, best.to);
  let end = { at: count, sum: -Infinity };
  own.reduce((total, value, row) => {
    if (total + value >= end.sum) end = { at: row + 1, sum: total + value };
    return total + value;
  }, 0);
  // Neither a row less nor a block with hardly any rows is likely to be printed.
  const lastCount = count - end.at <= 2 || end.at < count / 3 ? count : end.at;

  const tables = set.map((table) => {
    const rules = table.rules.slice(best.from, best.to + 1);
    while (rules.length <= count && rules.length > lastCount) rules.push(nearby(beyond(rules, 1), pictures).rule);
    return { ...table, rules, headed: table.headed || best.from > 0 };
  });
  const lasts = blocks.map(({ table }, index) =>
    Math.min(index === blocks.length - 1 ? lastCount : count, (tables[set.indexOf(table)]?.rules.length ?? 1) - 1),
  );
  return { tables, lasts };
}

/** Decides which rows hold moves, and cuts the tables into blocks. */
function toForm(set: readonly Table[], pictures: LinePictures): FoundForm {
  const { tables, lasts } = sameRows(set, pictures);
  const blocks = tables.flatMap((table) => table.pairs.map((pair) => ({ table, ...pair })));
  const boundary = ({ table }: (typeof blocks)[number], column: number) => table.columns[column]?.at ?? 0;

  /** Whether there is a rule between White and Black in some row; -1 is the one above all others. */
  const isDivided = (block: (typeof blocks)[number], row: number, enough = 0.55) => {
    const { rules } = block.table;
    const [upper, lower] = row < 0 ? [beyond(rules, -1), rules[0]] : [rules[row], rules[row + 1]];
    if (!upper || !lower) return false;
    const at = Math.round(boundary(block, block.white + 1) * ACROSS);
    return Math.max(...coverage([upper, lower], pictures).slice(at - 14, at + 15)) > enough;
  };
  const isInked = (table: Table, row: number, from: number, to: number) => {
    const [upper, lower] = [table.rules[row], table.rules[row + 1]];
    if (!upper || !lower) return false;
    const { width, height, ink } = pictures;
    let dark = 0;
    for (let i = 0; i < 20; i++) {
      const level = between(upper, lower, 0.2 + (i / 19) * 0.6);
      for (let j = 0; j < 40; j++) {
        const { x, y } = along(level, from + ((to - from) * (j + 0.5)) / 40);
        const [column, line] = [Math.round(x), Math.round(y)];
        if (column >= 0 && column < width && line >= 0 && line < height && ink[line * width + column]) dark += 1;
      }
    }
    return dark > 16;
  };

  // Printed numbers tell best where the moves begin: they are in every row, and not in a header.
  const numbers = blocks.map((block) => {
    const own = boundary(block, block.white);
    const before = block.white === 0 ? null : boundary(block, block.white - 1);
    const width = boundary(block, block.white + 1) - own;
    // Some forms have no rule beside the numbers, so they share White's column.
    const inside: [number, number] = [own + width * 0.03, own + width * 0.17];
    const rows = block.table.rules.length - 1;
    const look = ([from, to]: [number, number]) =>
      Array.from({ length: rows }, (_, row) => isInked(block.table, row, from, to));
    // On open forms they stand outside, before the rules begin.
    if (before === null && !block.table.columns[0]?.ruled) {
      const inked = look([-0.17, -0.04]);
      if (inked.filter(Boolean).length > rows * 0.75) return { inked, certain: true, isShared: false };
    }
    const inked = look(
      before !== null && own - before < width * WIDE
        ? [before + (own - before) * 0.15, own - (own - before) * 0.15]
        : inside,
    );
    const blank = inked.map((_, row) => !isInked(block.table, row, own + width * 0.25, boundary(block, block.white + 1) - width * 0.05));
    const share = inked.filter(Boolean).length / Math.max(1, rows);
    // In White's column, writing could be taken for numbers, so only empty rows count.
    const empty = inked.filter((_, row) => blank[row]);
    const isShared = before === null || own - before >= width * WIDE;
    const certain = isShared ? empty.length >= 2 && empty.filter(Boolean).length / empty.length > 0.8 && share > 0.85 : share > 0.75;
    return { inked, certain, isShared };
  });
  const numbered = numbers.filter(({ certain }) => certain);
  const rows = Math.max(...lasts);

  let skip = 0;
  if (numbered.length > 0) {
    while (skip < 3 && numbered.filter(({ inked }) => !inked[skip]).length > numbered.length / 2) skip += 1;
    if (skip === 3) skip = 0;
  }
  if (skip === 0) {
    // Without clear numbers: words above a column that is otherwise empty, or one row more than usual.
    const isHeader = blocks.some((block) => {
      const from = boundary(block, block.white);
      const to = boundary(block, block.white + 1);
      const at = (row: number) => isInked(block.table, row, from + (to - from) * 0.1, to - (to - from) * 0.1);
      return at(0) && !at(1) && !at(2) && !at(3);
    });
    if (isHeader || rows % 5 === 1) skip = 1;
  }
  // On open forms each move stands above a rule, so there is none above the first. The rule between White and Black
  // starts there all the same.
  const isOpen =
    skip === 0 &&
    tables.every(({ headed }) => !headed) &&
    // Most forms have a multiple of five rows, so less proof is enough where one is missing.
    blocks.filter((block) => isDivided(block, -1, rows % 5 === 4 ? 0.3 : 0.55)).length > blocks.length / 2;

  const forms: BlockForm[] = [];
  const corners: Quad[] = [];
  blocks.forEach((block, index) => {
    const { table, white, black } = block;
    const last = lasts[index] ?? 0;

    const sharesNumbers = numbers.some(({ certain, isShared }) => certain && isShared);
    const from = boundary(block, white);
    const to = boundary(block, black + 1);
    const start = sharesNumbers ? from + (boundary(block, white + 1) - from) * numbersEnd(block.table, from, boundary(block, white + 1), pictures) : from;
    const columns = table.columns.slice(white, black + 2).map(({ at, ruled }, column) => ({
      at: column === 0 ? 0 : (at - start) / (to - start),
      ruled: column === 0 && sharesNumbers ? false : ruled,
    }));
    const upper = isOpen ? beyond(table.rules, -1) : (table.rules[skip] as Rule);
    const lower = table.rules[last] as Rule;
    forms.push({
      rows: last - skip + (isOpen ? 1 : 0),
      columns,
      white: 0,
      black: black - white,
      firstMove: 0,
      firstRule: isOpen ? 1 : 0,
      top: 0,
    });
    // From all rules together, because a single one may be bent.
    const ends = table.rules.slice(skip, last + 1);
    const flat = ends.flatMap((_, row) => [{ x: 0, y: row }, { x: 1, y: row }]);
    const whole = fitTransform(flat, ends.flatMap((rule) => [along(rule, start), along(rule, to)]));
    const [top, bottom] = [isOpen ? -1 : 0, ends.length - 1];
    const at = (x: number, y: number) => applyTransform(whole ?? [], { x, y });
    corners.push(
      whole
        ? [at(0, top), at(1, top), at(1, bottom), at(0, bottom)]
        : [along(upper, start), along(upper, to), along(lower, to), along(lower, start)],
    );
  });
  return { form: otherForm(forms), corners };
}

/** How far into White's column the printed numbers reach, as a share of its width. */
function numbersEnd(table: Table, from: number, to: number, { width, height, ink }: LinePictures): number {
  const slots = 40;
  // Looking at the emptiest rows only, so that writing does not count.
  const rows = table.rules.slice(1).map((lower, index) => {
    const upper = table.rules[index] ?? lower;
    const dark = new Array<number>(slots).fill(0);
    for (let slot = 0; slot < slots; slot++) {
      for (let i = 0; i < 12; i++) {
        const { x, y } = along(between(upper, lower, 0.2 + i * 0.055), from + ((to - from) * (slot + 0.5)) / slots);
        const [column, line] = [Math.round(x), Math.round(y)];
        if (column >= 0 && column < width && line >= 0 && line < height && ink[line * width + column]) {
          dark[slot] = (dark[slot] ?? 0) + 1;
        }
      }
    }
    return { dark, sum: dark.slice(slots * 0.3).reduce((sum, value) => sum + value, 0) };
  });
  const emptiest = rows.sort((a, b) => a.sum - b.sum).slice(0, Math.max(4, rows.length >> 2));
  let end = 0;
  for (let slot = 0; slot < slots * 0.3; slot++) {
    if (emptiest.filter(({ dark }) => (dark[slot] ?? 0) > 0).length > emptiest.length * 0.2) end = slot + 1;
  }
  return Math.min(0.3, (end + 0.7) / slots);
}

// --- Small helpers

const length = ({ from, to }: Rule) => Math.hypot(to.x - from.x, to.y - from.y);
const middle = ({ from, to }: Rule) => (from.y + to.y) / 2;
const heightAt = ({ from, to }: Rule, x: number) =>
  from.y + ((to.y - from.y) * (x - from.x)) / Math.max(1, to.x - from.x);
const mix = (a: Point, b: Point, share: number): Point => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
});
const along = ({ from, to }: Rule, share: number) => mix(from, to, share);
const between = (a: Rule, b: Rule, share: number): Rule => ({
  from: mix(a.from, b.from, share),
  to: mix(a.to, b.to, share),
});
const ratio = (a: number, b: number) => Math.min(a, b) / Math.max(a, b);
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
