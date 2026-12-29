/**
 * Descriptions of printed forms. Nothing else depends on the number of blocks, rows or
 * columns: `find-form.ts` can describe a form that is not listed here.
 *
 * A form is a set of blocks side by side, each a grid of numbered moves. Positions
 * across a block are fractions from 0 to 1, so they do not depend on its size in a photo.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Corners in the order top left, top right, bottom right, bottom left. */
export type Quad = readonly [Point, Point, Point, Point];

export const UNIT_SQUARE: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export type Side = 'white' | 'black';

export interface Column {
  /** How far across the block, from 0 to 1. Measured from real sheets. */
  readonly at: number;
  /** False where a form has no vertical rule, and the horizontal ones simply end. */
  readonly ruled: boolean;
}

export type FormId = 'three-by-20' | 'two-by-27';

/** One block of numbered moves. */
export interface BlockForm {
  readonly rows: number;
  /** Column boundaries from left to right. */
  readonly columns: readonly Column[];
  /** The boundary on the left of each side's moves. */
  readonly white: number;
  readonly black: number;
  /** The boundary above the first move. Boundary 0 is the top of the block. */
  readonly firstMove: number;
  /** The first boundary that is really printed. */
  readonly firstRule: number;
  /** The boundary between the upper two corners, by which people move the block. */
  readonly top: number;
}

export interface Form {
  /** 'other': worked out from the lines in the photo, or by the user. */
  readonly id: FormId | 'other';
  readonly name: string;
  /** From left to right. The last one is often shorter. */
  readonly blocks: readonly BlockForm[];
}

interface KnownForm extends Form {
  readonly id: FormId;
}

/** How a form is written down: known ones by name, others in full. */
export type FormChoice = FormId | readonly BlockForm[];

const ruled = (at: number): Column => ({ at, ruled: true });
const open = (at: number): Column => ({ at, ruled: false });
const times = (count: number, block: BlockForm) => Array.from({ length: count }, () => block);

/** Forms measured on real sheets. They need no guessing, so they are preferred where they fit. */
export const FORMS: readonly [KnownForm, ...KnownForm[]] = [
  {
    // Closed boxes: a header row, then number, White, Black.
    id: 'three-by-20',
    name: '3 blocks of 20',
    blocks: times(3, {
      rows: 20,
      columns: [ruled(0), ruled(0.12), ruled(0.56), ruled(1)],
      white: 1,
      black: 2,
      firstMove: 1,
      firstRule: 0,
      top: 0,
    }),
  },
  {
    // Open sides: White, two clock times, Black. Each move is written above a rule, so
    // there is none above the first, and the numbers stand outside the grid.
    id: 'two-by-27',
    name: '2 blocks of 27',
    blocks: times(2, {
      rows: 27,
      columns: [open(0), ruled(0.36), ruled(0.498), ruled(0.622), open(1)],
      white: 0,
      black: 3,
      firstMove: 0,
      firstRule: 1,
      top: 1,
    }),
  },
];

export const MOST_BLOCKS = 5;
export const MOST_ROWS = 60;

export function otherForm(blocks: readonly BlockForm[]): Form {
  return { id: 'other', name: 'Other', blocks };
}

export function formOf(choice: FormChoice): Form {
  if (typeof choice !== 'string') return otherForm(choice);
  return FORMS.find((form) => form.id === choice) ?? FORMS[0];
}

export function choiceOf({ id, blocks }: Form): FormChoice {
  return id === 'other' ? blocks : id;
}

/**
 * The same block without its header and numbers. Its corners are those of the moves
 * themselves, which is what people expect when they put them in place by hand.
 */
export function movesOnly({ rows, columns, white, black, firstMove, firstRule }: BlockForm): BlockForm {
  const own = columns.slice(white, black + 2);
  const [from, to] = [own[0]?.at ?? 0, own.at(-1)?.at ?? 1];
  return {
    rows,
    columns: own.map(({ at, ruled: printed }) => ({ at: (at - from) / (to - from), ruled: printed })),
    white: 0,
    black: black - white,
    firstMove: 0,
    firstRule: Math.max(0, firstRule - firstMove),
    top: 0,
  };
}

/** Compared to the tallest block. One that is shorter than this has fewer rows, not narrower ones. */
const SHORT = 0.88;

/**
 * How many rows each block has, if a full one has `count`. They are printed alike, but the last
 * one is often cut short to leave room for something else, and then its height tells.
 */
export function rowsOfBlocks(corners: readonly Quad[], count: number): number[] {
  const heights = corners.map(([a, b, c, d]) => (Math.hypot(d.x - a.x, d.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y)) / 2);
  const tallest = Math.max(...heights);
  return heights.map((height) => {
    const share = tallest > 0 ? height / tallest : 1;
    return share < SHORT ? Math.max(1, Math.round(count * share)) : count;
  });
}

/** Horizontal boundaries in a block, counting any that is not printed. */
export function lineCount({ firstMove, rows }: BlockForm): number {
  return firstMove + rows + 1;
}

/** Where a grid of line crossings puts a move. `nodes[row][column]` is a crossing. */
export type Nodes = readonly (readonly Point[])[];

/** Nothing stops the pen at an open side, so cells reach this much further there. */
const OPEN_SIDE = 0.06;

export function cellQuad(form: BlockForm, nodes: Nodes, row: number, side: Side): Quad {
  const left = form[side];
  const top = form.firstMove + row;
  const at = (line: number, column: number): Point => {
    const node = nodes[line]?.[column];
    if (!node) throw new RangeError(`No grid crossing at line ${line}, column ${column}`);
    return node;
  };
  /** The crossing at `column`, moved away from `other` if no rule is printed there. */
  const edge = (line: number, column: number, other: number): Point => {
    const { x, y } = at(line, column);
    if (form.columns[column]?.ruled) return { x, y };
    const from = at(line, other);
    return { x: x + (x - from.x) * OPEN_SIDE, y: y + (y - from.y) * OPEN_SIDE };
  };
  return [
    edge(top, left, left + 1),
    edge(top, left + 1, left),
    edge(top + 1, left + 1, left),
    edge(top + 1, left, left + 1),
  ];
}

export function moveNumber(form: Form, block: number, row: number): number {
  return form.blocks.slice(0, block).reduce((sum, { rows }) => sum + rows, 0) + row + 1;
}

/** The numbers in a block, such as "21–40". */
export function moveRange(form: Form, block: number): string {
  return `${moveNumber(form, block, 0)}–${moveNumber(form, block, (form.blocks[block]?.rows ?? 1) - 1)}`;
}

/** A starting point for adjusting by hand when no grid could be found. */
export function defaultQuads(form: Form, width: number, height: number): Quad[] {
  const spacing = 0.9 / form.blocks.length;
  return form.blocks.map((_, block) => {
    const left = width * (0.06 + block * spacing);
    const right = left + width * spacing * 0.93;
    const top = height * 0.25;
    const bottom = height * 0.8;
    return [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];
  });
}
