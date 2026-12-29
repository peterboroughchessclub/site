/**
 * A verified sheet as one file: a line of JSON, then the photo as a JPEG. The app writes it,
 * the upload service checks it, and training/update.py reads it.
 */
import type { Notation } from '../recognition/notation';
import type { ReconstructedMove } from '../reconstruction/reconstruct';
import { FORMS, type Form, type FormId, type Nodes, type Point, type Quad, type Side } from './layout';

/**
 * Also the version of what the writer agrees to. 2: the sheet becomes public, and the writer is an adult.
 * After a change, publish the upload service again before the app.
 */
const VERSION = 2;
/** A photo as the app makes it is about half of this at most. */
export const MOST_BYTES = 6_000_000;
const NEWLINE = 10;

export interface SharedSheet {
  readonly version: number;
  /** Random, and used for nothing else. */
  readonly id: string;
  readonly savedOn: string;
  readonly form: FormId;
  /**
   * Which part of the first photo this is, as fractions of its size. The reader scales a photo
   * by its height, so it reads this part the same only if it is put back in its place.
   */
  readonly box: Box;
  /** Where each block was in that first photo. */
  readonly corners: readonly Quad[];
  readonly notation: Notation;
  /** The game, in standard notation. */
  readonly moves: readonly string[];
  /** Which move each cell holds, counted from 0: `{ "12w": 22 }`. */
  readonly cells: Readonly<Record<string, number>>;
  /** Cells that do not look like their move. Often something else was written. */
  readonly unlike: readonly string[];
  /** Random, and the same for all sheets by one person. Null if someone else wrote it. */
  readonly writer: string | null;
  readonly permission: 'own' | 'given';
}

interface Box extends Point {
  readonly width: number;
  readonly height: number;
}

interface Block {
  readonly corners: Quad;
  readonly nodes: Nodes;
}

export interface SharedArea {
  /** What may be seen, as fractions of the photo. Everything outside is painted over. */
  readonly outline: readonly Point[];
  /** The smallest box around it. */
  readonly box: Box;
}

/** Of a row. Names stand right above the grid, so there is little room to spare. */
const ABOVE = 0.2;
const BELOW = 0.3;
/** Of a block's width. Some forms have the move numbers outside the grid. */
const BESIDE = 0.1;

/** Only the moves: names, date and signatures stand outside the grid. */
export function sharedArea(form: Form, blocks: readonly Block[]): SharedArea {
  const top: Point[] = [];
  const bottom: Point[] = [];
  blocks.forEach(({ nodes }, index) => {
    const rows = nodes.length - 1;
    const [upper, lower] = [nodes[0], nodes.at(-1)];
    const [a, b, c, d] = [upper?.[0], upper?.at(-1), lower?.at(-1), lower?.[0]];
    if (!a || !b || !c || !d) throw new Error(`Form ${form.id} has an empty grid`);
    const left = index === 0 ? BESIDE : 0;
    const right = index === blocks.length - 1 ? BESIDE : 0;
    const from = (p: Point, side: Point, sideways: number, opposite: Point, down: number): Point => ({
      x: p.x + (p.x - side.x) * sideways + ((p.x - opposite.x) / rows) * down,
      y: p.y + (p.y - side.y) * sideways + ((p.y - opposite.y) / rows) * down,
    });
    top.push(from(a, b, left, d, ABOVE), from(b, a, right, c, ABOVE));
    bottom.push(from(d, c, left, a, BELOW), from(c, d, right, b, BELOW));
  });
  const inside = (value: number) => Math.min(1, Math.max(0, value));
  const outline = [...top, ...bottom.reverse()].map(({ x, y }) => ({ x: inside(x), y: inside(y) }));
  const x = Math.min(...outline.map((point) => point.x));
  const y = Math.min(...outline.map((point) => point.y));
  const width = Math.max(...outline.map((point) => point.x)) - x;
  const height = Math.max(...outline.map((point) => point.y)) - y;
  return { outline, box: { x, y, width, height } };
}

export function cellId(number: number, side: Side): string {
  return `${number}${side === 'white' ? 'w' : 'b'}`;
}

interface SheetFacts {
  readonly id: string;
  readonly savedOn: string;
  readonly form: FormId;
  readonly box: Box;
  readonly corners: readonly Quad[];
  readonly notation: Notation;
  readonly moves: readonly ReconstructedMove[];
  /** Which of the two players' sheets this is. */
  readonly sheet: number;
  readonly cells: readonly { readonly number: number; readonly side: Side }[];
  readonly writer: string | null;
}

export function describeSheet({ moves, sheet, cells, ...facts }: SheetFacts): SharedSheet {
  const held: Record<string, number> = {};
  const unlike: string[] = [];
  moves.forEach((move, ply) => {
    const index = move.cells[sheet] ?? null;
    const cell = index === null ? undefined : cells[index];
    if (!cell) return;
    const id = cellId(cell.number, cell.side);
    held[id] = ply;
    if (!move.matchesInk) unlike.push(id);
  });
  return {
    version: VERSION,
    ...facts,
    moves: moves.map(({ san }) => san),
    cells: held,
    unlike,
    permission: facts.writer === null ? 'given' : 'own',
  };
}

export function packSheet(sheet: SharedSheet, photo: BlobPart): Blob {
  return new Blob([JSON.stringify(sheet), '\n', photo], { type: 'application/octet-stream' });
}

/**
 * Checks a file from a stranger. The result holds only what is known here, so nothing else
 * can be smuggled in. Returns null for anything that this app did not make.
 */
export function unpackSheet(bytes: Uint8Array): { sheet: SharedSheet; photo: Uint8Array } | null {
  const end = bytes.subarray(0, 100_000).indexOf(NEWLINE);
  if (end < 0 || bytes.length > MOST_BYTES) return null;
  const photo = bytes.subarray(end + 1);
  // Every JPEG starts with these.
  if (photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)));
  } catch {
    return null;
  }
  const sheet = checkSheet(value);
  return sheet && { sheet, photo };
}

const ID = /^[0-9a-f]{32}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const SAN = /^(O-O(-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?)[+#]?$/;
const CELL = /^\d{1,2}[wb]$/;

export const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

function checkSheet(value: unknown): SharedSheet | null {
  if (typeof value !== 'object' || value === null) return null;
  const { version, id, savedOn, form, box, corners, notation, moves, cells, unlike, writer, permission } =
    value as Record<string, unknown>;
  const known = FORMS.find((own) => own.id === form);
  if (version !== VERSION || !isId(id) || !known) return null;
  if (typeof savedOn !== 'string' || !DATE.test(savedOn)) return null;
  if (notation !== 'algebraic' && notation !== 'descriptive') return null;
  if (writer !== null && !isId(writer)) return null;
  if (permission !== (writer === null ? 'given' : 'own')) return null;
  if (!Array.isArray(moves) || moves.length === 0 || moves.length > 400) return null;
  if (!moves.every((move): move is string => typeof move === 'string' && SAN.test(move))) return null;
  const part = checkBox(box);
  if (!part || !Array.isArray(corners) || corners.length !== known.blocks) return null;
  const quads = corners.map(checkQuad);
  if (!quads.every((quad) => quad !== null)) return null;

  if (typeof cells !== 'object' || cells === null) return null;
  const held = Object.entries(cells as Record<string, unknown>);
  const fits = ([cell, ply]: [string, unknown]) =>
    CELL.test(cell) && Number.isInteger(ply) && Number(ply) >= 0 && Number(ply) < moves.length;
  if (held.length === 0 || !held.every(fits)) return null;
  if (!Array.isArray(unlike) || !unlike.every((cell) => typeof cell === 'string' && cell in cells)) return null;
  return {
    version: VERSION,
    id,
    savedOn,
    form: known.id,
    box: part,
    corners: quads,
    notation,
    moves,
    cells: Object.fromEntries(held) as Record<string, number>,
    unlike: unlike as string[],
    writer,
    permission: writer === null ? 'given' : 'own',
  };
}

function checkBox(value: unknown): Box | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const isShare = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1;
  // Putting a tiny part back in its place would make an enormous picture.
  const isPart = (n: unknown): n is number => isShare(n) && n >= 0.1;
  return isShare(x) && isShare(y) && isPart(width) && isPart(height) ? { x, y, width, height } : null;
}

function checkQuad(value: unknown): Quad | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const points = value.map((point: unknown): Point | null => {
    if (typeof point !== 'object' || point === null) return null;
    const { x, y } = point as Record<string, unknown>;
    // A block may reach a little outside the photo.
    const near = (n: unknown): n is number => typeof n === 'number' && n > -1 && n < 2;
    return near(x) && near(y) ? { x, y } : null;
  });
  const [a, b, c, d] = points;
  return a && b && c && d ? [a, b, c, d] : null;
}
