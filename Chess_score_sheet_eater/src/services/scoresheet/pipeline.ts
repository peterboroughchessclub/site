/**
 * Turns a photo of a scoresheet into one small image per move, using OpenCV.
 *
 * This file does not know that it runs in a worker, so tests can call it from Node.
 */
import type cvModule from '@techstark/opencv-js';
import { findForm } from '../../core/scoresheet/find-form';
import { blockLike, findBlocks, type Shape } from '../../core/scoresheet/find-blocks';
import { findNames, HEADER, type Box } from '../../core/scoresheet/headers';
import type { GrayImage } from '../../core/scoresheet/image';
import { darkness, inkThreshold } from '../../core/scoresheet/ink';
import {
  cellQuad,
  defaultQuads,
  formOf,
  FORMS,
  lineCount,
  movesOnly,
  moveNumber,
  UNIT_SQUARE,
  type BlockForm,
  type Form,
  type FormChoice,
  type Nodes,
  type Point,
  type Quad,
  type Side,
} from '../../core/scoresheet/layout';
import { applyTransform, fitTransform, type Matrix3 } from '../../core/scoresheet/perspective';
import { flatNode, flatSize, snapGrid, type SnappedGrid } from '../../core/scoresheet/snap-grid';

type OpenCv = Awaited<typeof cvModule>;
type Mat = InstanceType<OpenCv['Mat']>;

export type { GrayImage };

export interface MoveCell {
  readonly number: number;
  readonly side: Side;
  readonly image: GrayImage;
  /** False if the cell looks blank. */
  readonly written: boolean;
}

/** Positions are fractions of the photo's width and height, so they suit any display size. */
export interface SheetBlock {
  readonly corners: Quad;
  readonly nodes: Nodes;
  /** The share of line crossings that were actually seen, from 0 to 1. */
  readonly found: number;
}

export interface SheetSteps {
  readonly evened: GrayImage;
  readonly ink: GrayImage;
  readonly lines: GrayImage;
}

export interface SheetReading {
  readonly form: Form;
  /** False when no grid was found and the blocks are only a starting guess. */
  readonly detected: boolean;
  readonly blocks: readonly SheetBlock[];
  readonly cells: readonly MoveCell[];
  /** Where the players' names are written, or null if the header is not a known one. */
  readonly names: { readonly white: GrayImage; readonly black: GrayImage } | null;
}

/** Finding lines needs no more detail than this, and small images are much faster. */
const WORKING_HEIGHT = 1600;
/** How much darker than the paper around it a faint rule is, of 255, and how long the part that is seen. */
const FAINT = 4;
const FAINT_LENGTH = 34;
const CELL_HEIGHT = 128;
/**
 * How wide the picture of a cell is. The reader learned from cells up to about 2.7 times as wide as high. In wider ones
 * that width would squeeze the writing, so they get a wider picture, up to the widest that the reader sees whole. See
 * "The shape of a cell" in docs/architecture.md.
 */
const CELL_WIDTH = 288;
const WIDEST_CELL = 450;
const USUAL_SHAPE = 2.7;
/** Pixels of a cut-out name for each unit of `HEADER`. */
const NAME_SCALE = 5;
/** Writing spills over the rules, so each crop takes in a little of its surroundings. */
const SPILL = { x: 0.04, y: 0.18 };
/** With fewer of its crossings visible than this, a form is not the one in the photo. */
const MIN_FIT = 0.5;
/** A block this complete is worth searching beside. */
const CLEAR_FIT = 0.7;
/** Beside a clear block less is enough, because part of it may be outside the photo. */
const PARTIAL_FIT = 0.35;
/** Space between blocks, as a share of a block's width. It differs from print to print. */
const BLOCK_GAPS = [0.04, 0.08, 0.12];
/** A known form is measured exactly, so it wins from a guess that is only a little better. */
const CLOSE_ENOUGH = 1.15;

export class ScoresheetPipeline {
  private readonly cv: OpenCv;
  /** Kept between calls, so that moving a corner does not repeat the slow steps. */
  private kept: { full: Mat; evened: Mat; horizontal: Mat; vertical: Mat } | null = null;
  private shapes: readonly Shape[] = [];
  /** The form as the lines suggest it, if they make one. */
  private worked: Candidate | null = null;

  constructor(cv: OpenCv) {
    this.cv = cv;
  }

  /** Processes a new photo from scratch. */
  open(photo: GrayImage): { steps: SheetSteps; reading: SheetReading } {
    this.close();
    return this.withMats((track) => {
      const { cv } = this;
      const size = new cv.Size(
        Math.round((photo.width * WORKING_HEIGHT) / photo.height),
        WORKING_HEIGHT,
      );
      const full = cv.matFromArray(photo.height, photo.width, cv.CV_8UC1, photo.data);
      const evened = new cv.Mat();
      const horizontal = new cv.Mat();
      const vertical = new cv.Mat();
      this.kept = { full, evened, horizontal, vertical };

      const small = track(new cv.Mat());
      cv.resize(full, small, size, 0, 0, cv.INTER_AREA);

      const paper = track(this.estimatePaper(small, track));
      cv.divide(small, paper, evened, 255);
      // The same correction at full size, for the cells. Shadows are smooth, so enlarging
      // the small estimate loses nothing.
      const largePaper = track(new cv.Mat());
      cv.resize(paper, largePaper, new cv.Size(full.cols, full.rows), 0, 0, cv.INTER_LINEAR);
      cv.divide(full, largePaper, full, 255);

      const ink = track(new cv.Mat());
      cv.adaptiveThreshold(
        evened,
        ink,
        255,
        cv.ADAPTIVE_THRESH_MEAN_C,
        cv.THRESH_BINARY_INV,
        25,
        18,
      );

      this.keepLines(ink, horizontal, 'horizontal', track);
      this.keepLines(ink, vertical, 'vertical', track);
      this.worked = this.workOut(toGray(ink));
      if (!this.worked || averageFit(this.worked.grids) < CLEAR_FIT) this.lookCloser(toGray(ink), track);
      const lines = track(new cv.Mat());
      cv.bitwise_or(this.kept.horizontal, this.kept.vertical, lines);

      this.shapes = this.shapesIn(lines, this.kept.horizontal, track);
      return {
        steps: { evened: toGray(evened), ink: toGray(ink), lines: toGray(lines) },
        reading: this.read(this.detect(FORMS, this.worked)) ?? this.guess(this.worked?.form ?? FORMS[0]),
      };
    });
  }

  /** Looks for one known form only, or, without a name, for any grid. */
  useForm(choice: FormChoice): SheetReading {
    if (typeof choice !== 'string') {
      return this.read(this.worked) ?? this.guess({ ...FORMS[0], id: 'other', blocks: FORMS[0].blocks.map(movesOnly) });
    }
    const form = formOf(choice);
    return this.read(this.detect([form], null)) ?? this.guess(form);
  }

  /**
   * Some forms have rules of fine dots, hardly darker than the paper. Averaging along a rule brings
   * it out, and blurs writing. That also finds more that is no rule, so it is only for when the usual
   * way finds too little, and only kept if it finds more.
   */
  private lookCloser(ink: GrayImage, track: Track): void {
    const { cv } = this;
    const kept = this.require();
    const before = { horizontal: kept.horizontal, vertical: kept.vertical, worked: this.worked };
    const faint = (size: InstanceType<OpenCv['Size']>) => {
      const soft = track(new cv.Mat());
      cv.blur(kept.evened, soft, size);
      const dark = track(new cv.Mat());
      cv.adaptiveThreshold(soft, dark, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 25, FAINT);
      return dark;
    };
    const horizontal = new cv.Mat();
    const vertical = new cv.Mat();
    this.keepLines(faint(new cv.Size(21, 1)), horizontal, 'horizontal', track, FAINT_LENGTH);
    this.keepLines(faint(new cv.Size(1, 21)), vertical, 'vertical', track, FAINT_LENGTH);
    this.kept = { ...kept, horizontal, vertical };
    const worked = this.workOut(ink);
    const isBetter = worked && averageFit(worked.grids) > averageFit(before.worked?.grids ?? []);
    if (isBetter) this.worked = worked;
    else this.kept = kept;
    for (const mat of isBetter ? [before.horizontal, before.vertical] : [horizontal, vertical]) mat.delete();
  }

  /** Works out a form that is not one of the known ones. */
  private workOut(ink: GrayImage): Candidate | null {
    const { horizontal, vertical } = this.require();
    const found = findForm({
      width: ink.width,
      height: ink.height,
      horizontal: toGray(horizontal).data,
      vertical: toGray(vertical).data,
      ink: ink.data,
    });
    if (!found) return null;
    const { form, corners } = found;
    const grids = form.blocks.map((block, index) => this.fitGrid(block, corners[index] ?? UNIT_SQUARE));
    return averageFit(grids) >= MIN_FIT ? { form, grids } : null;
  }

  /**
   * Fits every form that has the right number of blocks, and keeps the one whose printed
   * lines are really there.
   */
  private detect(forms: readonly Form[], worked: Candidate | null): Candidate | null {
    let best: (Candidate & { score: number }) | null = null;
    for (const form of forms) {
      const blocks = findBlocks(this.shapes, WORKING_HEIGHT, form.blocks.length);
      const grids =
        blocks?.map((block, index) => this.fitGrid(blockOf(form, index), block.corners)) ?? this.growFromOneBlock(form);
      if (!grids) continue;
      const score = averageFit(grids);
      if (score >= MIN_FIT && score > (best?.score ?? 0)) best = { form, grids, score };
    }
    if (!worked) return best;
    // Several forms can fit the same lines, but the right one leaves few of them unexplained.
    return best && explained(best) * CLOSE_ENOUGH >= explained(worked) ? best : worked;
  }

  private read(candidate: Candidate | null): SheetReading | null {
    if (!candidate) return null;
    const { form, grids } = candidate;
    return { detected: true, ...this.cutCells(form, grids), names: this.cutNames(form, grids) };
  }

  /** Somewhere to start from by hand. */
  private guess(form: Form): SheetReading {
    const { cols, rows } = this.require().evened;
    const grids = defaultQuads(form, cols, rows).map((quad, index) => this.fitGrid(blockOf(form, index), quad));
    return { detected: false, ...this.cutCells(form, grids), names: null };
  }

  /**
   * For when the blocks do not all show up as shapes of their own: one is cut off by the
   * edge of the photo, or artwork on the paper joins two together. One clear block is
   * enough to know where its neighbours must be.
   */
  private growFromOneBlock(form: Form): BlockGrid[] | null {
    // A grid stretched over two joined blocks can fit well too, but then its neighbours
    // are missing. So each start is judged by the whole set it leads to.
    const count = form.blocks.length;
    let best: BlockGrid[] | null = null;
    for (const { corners } of blockLike(this.shapes, WORKING_HEIGHT).slice(0, 4)) {
      const first = this.fitGrid(blockOf(form, 0), corners);
      if (first.found < CLEAR_FIT) continue;
      const grids = [first];
      for (const direction of [1, -1] as const) {
        let last = first;
        while (grids.length < count) {
          const next = this.neighbour(blockOf(form, 0), last, direction);
          if (!next) break;
          grids.splice(direction === 1 ? grids.length : 0, 0, next);
          last = next;
        }
      }
      if (grids.length === count && averageFit(grids) > averageFit(best ?? [])) best = grids;
    }
    return best;
  }
  /** The block to the right (1) or left (-1) of another, if its lines are there. */
  private neighbour(form: BlockForm, { nodes }: BlockGrid, direction: 1 | -1): BlockGrid | null {
    const toPhoto = fitTransform(flatCorners(form), outerCorners(form, nodes));
    if (!toPhoto) return null;
    const [left, right] = flatCorners(form);
    let best: BlockGrid | null = null;
    for (const gap of BLOCK_GAPS) {
      const by = direction * (1 + gap) * (right.x - left.x);
      const quad = mapQuad(flatCorners(form), ({ x, y }) => applyTransform(toPhoto, { x: x + by, y }));
      const grid = this.fitGrid(form, quad);
      if (grid.found > (best?.found ?? 0)) best = grid;
    }
    return best && best.found >= PARTIAL_FIT ? best : null;
  }
  /** Repeats the last steps with block corners placed by the user. */
  adjust(choice: FormChoice, corners: readonly Quad[]): SheetReading {
    const { cols, rows } = this.require().evened;
    const form = formOf(choice);
    const quads = corners.map((quad) => mapQuad(quad, ({ x, y }) => ({ x: x * cols, y: y * rows })));
    // Corners of a known form are found, or from when only those could be adjusted.
    const placed = form.id === 'other';
    const grids = quads.map((quad, index) => this.fitGrid(blockOf(form, index), quad, placed));
    return { detected: true, ...this.cutCells(form, grids), names: this.cutNames(form, grids) };
  }

  close(): void {
    if (this.kept) Object.values(this.kept).forEach((mat) => mat.delete());
    this.kept = null;
  }

  /**
   * Estimates the bare paper, with the writing removed. A shadow darkens the paper and the
   * ink on it alike, so dividing the photo by this cancels the shadow.
   */
  private estimatePaper(source: Mat, track: Track): Mat {
    const { cv } = this;
    const paper = new cv.Mat();
    const brush = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(25, 25)));
    // "Closing" removes dark details smaller than the brush: writing and rules.
    cv.morphologyEx(source, paper, cv.MORPH_CLOSE, brush);
    cv.medianBlur(paper, paper, 31);
    return paper;
  }

  /** Keeps only strokes that run in one direction for longer than handwriting does. */
  private keepLines(
    ink: Mat,
    target: Mat,
    direction: 'horizontal' | 'vertical',
    track: Track,
    shortest = 26,
  ): void {
    const { cv } = this;
    const brush = (length: number, thickness: number) =>
      track(
        cv.getStructuringElement(
          cv.MORPH_RECT,
          direction === 'horizontal'
            ? new cv.Size(length, thickness)
            : new cv.Size(thickness, length),
        ),
      );
    // Thickening first lets a tilted line still contain a straight run.
    const thick = track(new cv.Mat());
    cv.dilate(ink, thick, brush(1, 3));
    cv.morphologyEx(thick, target, cv.MORPH_OPEN, brush(shortest, 1));
  }

  private shapesIn(lines: Mat, horizontal: Mat, track: Track): Shape[] {
    const { cv } = this;
    const joined = track(new cv.Mat());
    const brush = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    cv.dilate(lines, joined, brush);

    const labels = track(new cv.Mat());
    const stats = track(new cv.Mat());
    const centroids = track(new cv.Mat());
    const count = cv.connectedComponentsWithStats(joined, labels, stats, centroids);

    const shapes: Shape[] = [];
    for (let label = 1; label < count; label++) {
      const [left = 0, top = 0, width = 0, height = 0] = stats.data32S.subarray(label * stats.cols);
      if (height < lines.rows * 0.15) continue;
      const box = { left, top, width, height };
      shapes.push({ ...box, corners: ruleEnds(labels.data32S, horizontal.data, labels.cols, label, box) });
    }
    return shapes;
  }

  private cutCells(form: Form, grids: readonly BlockGrid[]): Omit<SheetReading, 'detected' | 'names'> {
    const { evened } = this.require();
    const blocks: SheetBlock[] = [];
    const cut: CutCell[] = [];

    grids.forEach(({ nodes, found }, block) => {
      const own = blockOf(form, block);
      const rows = Array.from({ length: own.rows }, (_, row) => row);
      const widths = {
        white: pictureWidth(rows.map((row) => cellQuad(own, nodes, row, 'white'))),
        black: pictureWidth(rows.map((row) => cellQuad(own, nodes, row, 'black'))),
      };
      for (const row of rows) {
        for (const side of ['white', 'black'] as const) {
          const number = moveNumber(form, block, row);
          cut.push(this.cutCell(cellQuad(own, nodes, row, side), number, side, widths[side]));
        }
      }
      const fraction = ({ x, y }: Point) => ({ x: x / evened.cols, y: y / evened.rows });
      blocks.push({
        corners: mapQuad(outerCorners(own, nodes), fraction),
        nodes: nodes.map((line) => line.map(fraction)),
        found,
      });
    });
    const threshold = inkThreshold(cut.map((cell) => cell.darkness));
    const cells = cut.map(({ darkness: level, ...cell }) => ({ ...cell, written: level < threshold }));
    return { form, blocks, cells };
  }

  /** Flattens the space above the grid, and looks there for printed labels it knows. */
  private cutNames(form: Form, grids: readonly BlockGrid[]): SheetReading['names'] {
    const { full, evened } = this.require();
    const [first, last] = [grids[0], grids.at(-1)];
    if (!first || !last) return null;
    const [topLeft, , , bottomLeft] = outerCorners(blockOf(form, 0), first.nodes);
    const [, topRight, bottomRight] = outerCorners(blockOf(form, grids.length - 1), last.nodes);
    const scale = full.rows / evened.rows;
    const corners = [topLeft, topRight, bottomRight, bottomLeft].map(({ x, y }) => ({ x: x * scale, y: y * scale }));
    const { width, height, gridHeight } = HEADER;

    return this.withMats((track) => {
      const cut = (box: Box, factor: number) => {
        const target = mapQuad(UNIT_SQUARE, ({ x, y }) => ({
          x: (x * width - box.x) * factor,
          y: (height + y * gridHeight - box.y) * factor,
        }));
        const toPhoto = fitTransform(target, corners);
        if (!toPhoto) return null;
        return this.warp(full, toPhoto, Math.round(box.width * factor), Math.round(box.height * factor), 255, track);
      };
      // Made large and then smaller, because looking up single pixels would lose thin strokes.
      const large = cut({ x: 0, y: 0, width, height }, 4);
      if (!large) return null;
      const small = track(new this.cv.Mat());
      this.cv.resize(large, small, new this.cv.Size(width, height), 0, 0, this.cv.INTER_AREA);
      const found = findNames(toGray(small));
      const white = found && cut(found.white, NAME_SCALE);
      const black = found && cut(found.black, NAME_SCALE);
      return white && black ? { white: toGray(white), black: toGray(black) } : null;
    });
  }

  /**
   * Alternates between flattening the block and snapping its lines, improving each time. But each
   * time could move it further from corners that were `placed` by hand.
   */
  private fitGrid(form: BlockForm, quad: Quad, placed = false): BlockGrid {
    let toPhoto = fitTransform(flatCorners(form), quad);

    let best: { grid: SnappedGrid; toPhoto: Matrix3 } | null = null;

    for (let round = 0; round < (placed ? 1 : 4) && toPhoto; round++) {
      const matrix: Matrix3 = toPhoto;
      const grid = this.snap(form, matrix, placed);
      if (best && grid.found < best.grid.found) break;
      best = { grid, toPhoto: matrix };

      const from: Point[] = [];
      const to: Point[] = [];
      grid.nodes.forEach((line, i) =>
        line.forEach((node, j) => {
          if (!grid.seen[i]?.[j]) return;
          from.push(flatNode(form, i, j));
          to.push(applyTransform(matrix, node));
        }),
      );
      // With few crossings to go on, a new fit could be worse than the corners given.
      toPhoto = from.length >= 20 ? fitTransform(from, to) : null;
    }
    if (!best) throw new Error('The corners of a block must form a four-sided shape');

    const { grid, toPhoto: matrix } = best;
    return {
      nodes: grid.nodes.map((line) => line.map((node) => applyTransform(matrix, node))),
      found: grid.found,
    };
  }

  private snap(form: BlockForm, toPhoto: Matrix3, placed: boolean): SnappedGrid {
    const { width, height } = flatSize(form);
    const { horizontal, vertical } = this.require();
    return this.withMats((track) => {
      // Copied, because `mat.data` is only a view of WebAssembly's memory: if a later
      // allocation makes that memory grow, existing views silently become empty.
      const flatten = (source: Mat) =>
        toGray(this.warp(source, toPhoto, width, height, 0, track)).data;
      return snapGrid(form, flatten(horizontal), flatten(vertical), placed);
    });
  }

  private cutCell(quad: Quad, number: number, side: Side, imageWidth: number): CutCell {
    const { full, evened } = this.require();
    const scale = full.rows / evened.rows;
    return this.withMats((track) => {
      const cut = (source: Mat, factor: number, spill: Point, width: number, height: number) => {
        const target = mapQuad(UNIT_SQUARE, ({ x, y }) => ({
          x: ((x + spill.x) / (1 + 2 * spill.x)) * width,
          y: ((y + spill.y) / (1 + 2 * spill.y)) * height,
        }));
        const toPhoto = fitTransform(
          target,
          quad.map(({ x, y }) => ({ x: x * factor, y: y * factor })),
        );
        if (!toPhoto) throw new Error(`Move ${number} has no area to cut out`);
        return this.warp(source, toPhoto, width, height, 255, track);
      };

      const image = toGray(cut(full, scale, SPILL, imageWidth, CELL_HEIGHT));
      // Negative spill: stay clear of the rules when judging whether there is any writing.
      const inside = cut(evened, 1, { x: -0.08, y: -0.15 }, 72, 24);
      // Tails of letters hang into the cell below, but not past its upper part.
      const lower = inside.data.subarray(72 * 8);
      return { number, side, image, darkness: darkness(lower) };
    });
  }

  /** Fills a new image by looking up each of its pixels in `source`. */
  private warp(
    source: Mat,
    toSource: Matrix3,
    width: number,
    height: number,
    outside: number,
    track: Track,
  ): Mat {
    const { cv } = this;
    const matrix = track(cv.matFromArray(3, 3, cv.CV_64FC1, [...toSource]));
    const target = track(new cv.Mat());
    cv.warpPerspective(
      source,
      target,
      matrix,
      new cv.Size(width, height),
      cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,
      cv.BORDER_CONSTANT,
      new cv.Scalar(outside),
    );
    return target;
  }

  private require() {
    if (!this.kept) throw new Error('No photo is open');
    return this.kept;
  }

  /**
   * OpenCV images live in WebAssembly's own memory, which JavaScript's garbage collector
   * cannot see. Each must be deleted by hand; this does so for every one passed to `track`.
   */
  private withMats<T>(work: (track: Track) => T): T {
    const mats: Mat[] = [];
    try {
      return work((mat) => {
        mats.push(mat);
        return mat;
      });
    } finally {
      mats.forEach((mat) => mat.delete());
    }
  }
}

interface Candidate {
  readonly form: Form;
  readonly grids: readonly BlockGrid[];
}

type Track = (mat: Mat) => Mat;
type BlockGrid = Pick<SheetBlock, 'nodes' | 'found'>;
type CutCell = Omit<MoveCell, 'written'> & { readonly darkness: number };

/** Copies an image out of WebAssembly memory, so that it outlives the Mat. */
function toGray(mat: Mat): GrayImage {
  return { width: mat.cols, height: mat.rows, data: new Uint8Array(mat.data) };
}

/**
 * The ends of a shape's first and last horizontal rules. Vertical rules are ignored,
 * because on some forms they stick out past the grid.
 */
function ruleEnds(
  labels: Int32Array,
  horizontal: Uint8Array,
  imageWidth: number,
  label: number,
  { left, top, width, height }: Omit<Shape, 'corners'>,
): Quad {
  const middle = { x: left + width / 2, y: top + height / 2 };
  let [topLeft, topRight, bottomRight, bottomLeft] = [middle, middle, middle, middle];
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < left + width; x++) {
      const pixel = y * imageWidth + x;
      if (labels[pixel] !== label || !horizontal[pixel]) continue;
      const point = { x, y };
      if (x + y < topLeft.x + topLeft.y) topLeft = point;
      if (x - y > topRight.x - topRight.y) topRight = point;
      if (x + y > bottomRight.x + bottomRight.y) bottomRight = point;
      if (x - y < bottomLeft.x - bottomLeft.y) bottomLeft = point;
    }
  }
  return [topLeft, topRight, bottomRight, bottomLeft];
}

function blockOf(form: Form, index: number): BlockForm {
  const block = form.blocks[index];
  if (!block) throw new RangeError(`This form has no block ${index + 1}`);
  return block;
}

/** How many crossings of printed lines a form accounts for. */
function explained({ form, grids }: Candidate): number {
  return grids.reduce((sum, { found }, index) => sum + found * lineCount(movesOnly(blockOf(form, index))), 0);
}

function averageFit(grids: readonly BlockGrid[]): number {
  return grids.reduce((sum, { found }) => sum + found, 0) / Math.max(1, grids.length);
}

/** The same corners on perfectly flat paper. */
function flatCorners(form: BlockForm): Quad {
  const right = form.columns.length - 1;
  const bottom = lineCount(form) - 1;
  return [
    flatNode(form, form.top, 0),
    flatNode(form, form.top, right),
    flatNode(form, bottom, right),
    flatNode(form, bottom, 0),
  ];
}

/** The same for a whole column, because a row that lies a little closer to the next has no other writing. */
function pictureWidth(cells: readonly Quad[]): number {
  const shape = cells.reduce((sum, cell) => sum + proportions(cell), 0) / Math.max(1, cells.length);
  return Math.round(Math.min(WIDEST_CELL, CELL_WIDTH * Math.max(1, shape / USUAL_SHAPE)));
}

/** How many times as wide as high. */
function proportions([a, b, c, d]: Quad): number {
  const length = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y);
  return (length(a, b) + length(d, c)) / (length(a, d) + length(b, c));
}

/** The corners that a person can drag. */
function outerCorners(form: BlockForm, nodes: Nodes): Quad {
  const first = nodes[form.top];
  const last = nodes.at(-1);
  const corners = [first?.[0], first?.at(-1), last?.at(-1), last?.[0]];
  const [a, b, c, d] = corners;
  if (!a || !b || !c || !d) throw new Error('The grid is empty');
  return [a, b, c, d];
}

function mapQuad([a, b, c, d]: Quad, change: (point: Point) => Point): Quad {
  return [change(a), change(b), change(c), change(d)];
}
