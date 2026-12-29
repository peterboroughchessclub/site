/**
 * Turns a photo of a scoresheet into one small image per move, using OpenCV.
 *
 * This file does not know that it runs in a worker, so tests can call it from Node.
 */
import type cvModule from '@techstark/opencv-js';
import { blockLike, findBlocks, type Shape } from '../../core/scoresheet/find-blocks';
import { findNames, HEADER, type Box } from '../../core/scoresheet/headers';
import type { GrayImage } from '../../core/scoresheet/image';
import { darkness, inkThreshold } from '../../core/scoresheet/ink';
import {
  cellQuad,
  defaultQuads,
  formById,
  FORMS,
  lineCount,
  moveNumber,
  UNIT_SQUARE,
  type Form,
  type FormId,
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
export const CELL_WIDTH = 288;
export const CELL_HEIGHT = 128;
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

export class ScoresheetPipeline {
  private readonly cv: OpenCv;
  /** Kept between calls, so that moving a corner does not repeat the slow steps. */
  private kept: { full: Mat; evened: Mat; horizontal: Mat; vertical: Mat } | null = null;
  private shapes: readonly Shape[] = [];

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
      const lines = track(new cv.Mat());
      cv.bitwise_or(horizontal, vertical, lines);

      this.shapes = this.shapesIn(lines, horizontal, track);
      return {
        steps: { evened: toGray(evened), ink: toGray(ink), lines: toGray(lines) },
        reading: this.detect(FORMS),
      };
    });
  }

  /** Looks for one form only, chosen by the user. */
  useForm(id: FormId): SheetReading {
    return this.detect([formById(id)]);
  }

  /**
   * Fits every form that has the right number of blocks, and keeps the one whose printed
   * lines are really there.
   */
  private detect(forms: readonly [Form, ...Form[]]): SheetReading {
    const { cols, rows } = this.require().evened;
    let best: { form: Form; grids: BlockGrid[]; score: number } | null = null;
    for (const form of forms) {
      const blocks = findBlocks(this.shapes, WORKING_HEIGHT, form.blocks);
      const grids =
        blocks?.map((block) => this.fitGrid(form, block.corners)) ?? this.growFromOneBlock(form);
      if (!grids) continue;
      const score = averageFit(grids);
      if (score >= MIN_FIT && score > (best?.score ?? 0)) best = { form, grids, score };
    }
    if (best) {
      const { form, grids } = best;
      return { detected: true, ...this.cutCells(form, grids), names: this.cutNames(form, grids) };
    }

    const [form] = forms;
    const grids = defaultQuads(form, cols, rows).map((quad) => this.fitGrid(form, quad));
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
    let best: BlockGrid[] | null = null;
    for (const { corners } of blockLike(this.shapes, WORKING_HEIGHT).slice(0, 4)) {
      const first = this.fitGrid(form, corners);
      if (first.found < CLEAR_FIT) continue;
      const grids = [first];
      for (const direction of [1, -1] as const) {
        let last = first;
        while (grids.length < form.blocks) {
          const next = this.neighbour(form, last, direction);
          if (!next) break;
          grids.splice(direction === 1 ? grids.length : 0, 0, next);
          last = next;
        }
      }
      if (grids.length === form.blocks && averageFit(grids) > averageFit(best ?? [])) best = grids;
    }
    return best;
  }
  /** The block to the right (1) or left (-1) of another, if its lines are there. */
  private neighbour(form: Form, { nodes }: BlockGrid, direction: 1 | -1): BlockGrid | null {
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
  adjust(id: FormId, corners: readonly Quad[]): SheetReading {
    const { cols, rows } = this.require().evened;
    const form = formById(id);
    const quads = corners.map((quad) => mapQuad(quad, ({ x, y }) => ({ x: x * cols, y: y * rows })));
    const grids = quads.map((quad) => this.fitGrid(form, quad));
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
    cv.morphologyEx(thick, target, cv.MORPH_OPEN, brush(26, 1));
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
      for (let row = 0; row < form.rows; row++) {
        for (const side of ['white', 'black'] as const) {
          const number = moveNumber(form, block, row);
          cut.push(this.cutCell(cellQuad(form, nodes, row, side), number, side));
        }
      }
      const fraction = ({ x, y }: Point) => ({ x: x / evened.cols, y: y / evened.rows });
      blocks.push({
        corners: mapQuad(outerCorners(form, nodes), fraction),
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
    const [topLeft, , , bottomLeft] = outerCorners(form, first.nodes);
    const [, topRight, bottomRight] = outerCorners(form, last.nodes);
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

  /** Alternates between flattening the block and snapping its lines, improving each time. */
  private fitGrid(form: Form, quad: Quad): BlockGrid {
    let toPhoto = fitTransform(flatCorners(form), quad);

    let best: { grid: SnappedGrid; toPhoto: Matrix3 } | null = null;

    for (let round = 0; round < 4 && toPhoto; round++) {
      const matrix: Matrix3 = toPhoto;
      const grid = this.snap(form, matrix);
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

  private snap(form: Form, toPhoto: Matrix3): SnappedGrid {
    const { width, height } = flatSize(form);
    const { horizontal, vertical } = this.require();
    return this.withMats((track) => {
      // Copied, because `mat.data` is only a view of WebAssembly's memory: if a later
      // allocation makes that memory grow, existing views silently become empty.
      const flatten = (source: Mat) =>
        toGray(this.warp(source, toPhoto, width, height, 0, track)).data;
      return snapGrid(form, flatten(horizontal), flatten(vertical));
    });
  }

  private cutCell(quad: Quad, number: number, side: Side): CutCell {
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

      const image = toGray(cut(full, scale, SPILL, CELL_WIDTH, CELL_HEIGHT));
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

function averageFit(grids: readonly BlockGrid[]): number {
  return grids.reduce((sum, { found }) => sum + found, 0) / Math.max(1, grids.length);
}

/** The corners of the printed part on perfectly flat paper. */
function flatCorners(form: Form): Quad {
  const right = form.columns.length - 1;
  const bottom = lineCount(form) - 1;
  return [
    flatNode(form, form.firstRule, 0),
    flatNode(form, form.firstRule, right),
    flatNode(form, bottom, right),
    flatNode(form, bottom, 0),
  ];
}
/** The corners of the printed part, which are what a person can see and drag to. */
function outerCorners(form: Form, nodes: Nodes): Quad {
  const first = nodes[form.firstRule];
  const last = nodes.at(-1);
  const corners = [first?.[0], first?.at(-1), last?.at(-1), last?.[0]];
  const [a, b, c, d] = corners;
  if (!a || !b || !c || !d) throw new Error('The grid is empty');
  return [a, b, c, d];
}

function mapQuad([a, b, c, d]: Quad, change: (point: Point) => Point): Quad {
  return [change(a), change(b), change(c), change(d)];
}
