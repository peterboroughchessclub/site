import { describe, expect, it } from 'vitest';
import { findBlocks, type Shape } from '../../src/core/scoresheet/find-blocks';
import { darkness, inkThreshold } from '../../src/core/scoresheet/ink';
import {
  cellQuad,
  FORMS,
  type BlockForm,
  type Form,
  formOf,
  lineCount,
  moveNumber,
  rowsOfBlocks,
  UNIT_SQUARE,
  type Point,
  type Quad,
} from '../../src/core/scoresheet/layout';
import { applyTransform, fitTransform } from '../../src/core/scoresheet/perspective';
import { flatNode, flatSize, snapGrid } from '../../src/core/scoresheet/snap-grid';

const shape = (left: number, top: number, width: number, height: number): Shape => ({
  left,
  top,
  width,
  height,
  corners: UNIT_SQUARE,
});

describe('findBlocks', () => {
  it('picks the three matching blocks, left to right, from other shapes', () => {
    // The first four were measured on a real photo; the last is a long table edge.
    const found = findBlocks(
      [
        shape(498, 359, 251, 808),
        shape(0, 337, 264, 819),
        shape(613, 90, 287, 163),
        shape(243, 359, 254, 806),
        shape(870, 0, 30, 1600),
      ],
      1600,
      3,
    );
    expect(found?.map((block) => block.left)).toEqual([0, 243, 498]);
  });

  it('returns null when there are not three', () => {
    expect(findBlocks([shape(0, 0, 250, 800), shape(300, 0, 250, 800)], 1600, 3)).toBeNull();
    // Three alike, but on top of each other.
    const stacked = [0, 10, 20].map((left) => shape(left, 0, 250, 800));
    expect(findBlocks(stacked, 1600, 3)).toBeNull();
  });
});

describe('fitTransform', () => {
  const tilted: Point[] = [
    { x: 120, y: 80 },
    { x: 900, y: 140 },
    { x: 860, y: 1500 },
    { x: 40, y: 1400 },
  ];

  it('takes four corners exactly to four others', () => {
    const transform = fitTransform(UNIT_SQUARE, tilted);
    if (!transform) throw new Error('no transform');
    UNIT_SQUARE.forEach((corner, index) => {
      const moved = applyTransform(transform, corner);
      expect(moved.x).toBeCloseTo(tilted[index]?.x ?? NaN, 4);
      expect(moved.y).toBeCloseTo(tilted[index]?.y ?? NaN, 4);
    });
  });

  it('refuses points that lie on one line', () => {
    const line = [0, 1, 2, 3].map((n) => ({ x: n, y: n }));
    expect(fitTransform(line, tilted)).toBeNull();
  });
});

/** All blocks of these forms are alike. */
function blockOf({ blocks: [block] }: Form): BlockForm {
  if (!block) throw new Error('This form has no blocks');
  return block;
}

describe.each(FORMS)('snapGrid on $name', (known) => {
  const form = blockOf(known);
  const FLAT = flatSize(form);
  const last = lineCount(form) - 1;
  /** Draws the rules displaced by `shift`, leaving out anything `hidden`. */
  function draw(
    shift: (line: number, column: number) => Point,
    hidden: (point: Point) => boolean = () => false,
  ) {
    const horizontal = new Uint8Array(FLAT.width * FLAT.height);
    const vertical = new Uint8Array(FLAT.width * FLAT.height);
    const node = (line: number, column: number) => {
      const flat = flatNode(form, line, column);
      const by = shift(line, column);
      return { x: flat.x + by.x, y: flat.y + by.y };
    };
    const stroke = (image: Uint8Array, from: Point, to: Point) => {
      const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)) * 2;
      for (let i = 0; i <= steps; i++) {
        const x = from.x + ((to.x - from.x) * i) / steps;
        const y = from.y + ((to.y - from.y) * i) / steps;
        if (!hidden({ x, y })) image[Math.round(y) * FLAT.width + Math.round(x)] = 255;
      }
    };
    // Only what the form really prints.
    for (let line = 0; line <= last; line++) {
      form.columns.forEach(({ ruled }, column) => {
        const more = column < form.columns.length - 1;
        if (more && line >= form.firstRule) {
          stroke(horizontal, node(line, column), node(line, column + 1));
        }
        if (ruled && line < last) stroke(vertical, node(line, column), node(line + 1, column));
      });
    }
    return { horizontal, vertical, node };
  }

  function largestError(
    grid: ReturnType<typeof snapGrid>,
    node: (line: number, column: number) => Point,
  ): number {
    const errors = grid.nodes.flatMap((row, line) =>
      row.map((found, column) => {
        const actual = node(line, column);
        return Math.hypot(found.x - actual.x, found.y - actual.y);
      }),
    );
    return Math.max(...errors);
  }

  const curl = (line: number, column: number) => ({
    x: 6 * Math.sin(line / 7),
    y: 8 * Math.sin(line / 5 + column / 4),
  });

  it('follows lines on curled paper', () => {
    const { horizontal, vertical, node } = draw(curl);
    const grid = snapGrid(form, horizontal, vertical);
    expect(grid.found).toBeGreaterThan(0.95);
    // Boundaries that are not printed can only be estimated.
    expect(largestError(grid, node)).toBeLessThan(form.firstRule === 0 ? 3 : 6);
  });

  it('does not slip to the next row where paper bends by more than half a row', () => {
    const bend = (line: number) => ({ x: 0, y: 24 * Math.sin((line / last) * Math.PI) });
    const { horizontal, vertical, node } = draw(bend);
    expect(largestError(snapGrid(form, horizontal, vertical), node)).toBeLessThan(5);
  });

  it('follows rows that get higher towards the camera, between corners placed by hand', () => {
    const bend = (line: number) => ({ x: 0, y: -38 * Math.sin((line / last) * Math.PI) });
    const { horizontal, vertical, node } = draw(bend);
    expect(largestError(snapGrid(form, horizontal, vertical, true), node)).toBeLessThan(6);
  });

  it('estimates crossings hidden by a thumb from their neighbours', () => {
    const thumb = ({ x, y }: Point) => x < 150 && y > 450 && y < 570;
    const { horizontal, vertical, node } = draw(curl, thumb);
    const grid = snapGrid(form, horizontal, vertical);
    expect(grid.seen[14]?.[0]).toBe(false);
    expect(largestError(grid, node)).toBeLessThan(6);
  });

  it('reports that nothing was found on an empty picture', () => {
    const blank = new Uint8Array(FLAT.width * FLAT.height);
    const grid = snapGrid(form, blank, blank);
    expect(grid.found).toBe(0);
    expect(grid.nodes[3]?.[2]).toEqual(flatNode(form, 3, 2));
  });
});

describe('cells', () => {
  const boxes = formOf('three-by-20');
  const open = formOf('two-by-27');

  it('number moves down each block in turn', () => {
    expect(moveNumber(boxes, 0, 0)).toBe(1);
    expect(moveNumber(boxes, 1, 0)).toBe(21);
    expect(moveNumber(boxes, 2, 19)).toBe(60);
    expect(moveNumber(open, 1, 26)).toBe(54);
  });

  it('skip headers, numbers and clock times', () => {
    const nodes = Array.from({ length: 28 }, (_, line) =>
      [0, 1, 2, 3, 4].map((column) => ({ x: column, y: line })),
    );
    expect(cellQuad(blockOf(boxes), nodes, 0, 'white')[0]).toEqual({ x: 1, y: 1 });
    expect(cellQuad(blockOf(boxes), nodes, 19, 'black')[2]).toEqual({ x: 3, y: 21 });
    // A little wider at the open sides, where writing can run on.
    expect(cellQuad(blockOf(open), nodes, 0, 'white')[0]).toEqual({ x: -0.06, y: 0 });
    expect(cellQuad(blockOf(open), nodes, 0, 'white')[1]).toEqual({ x: 1, y: 0 });
    expect(cellQuad(blockOf(open), nodes, 26, 'black')[2]).toEqual({ x: 4.06, y: 27 });
  });
});

describe('ink', () => {
  it('measures the darkest strokes, not the average', () => {
    const cell = new Uint8Array(1000).fill(240);
    expect(darkness(cell)).toBe(240);
    cell.fill(60, 0, 30);
    expect(darkness(cell)).toBe(60);
  });

  it('separates ink from paper for a dark pen and for a light one', () => {
    // Extremes measured on two real sheets.
    const dark = inkThreshold([40, 47, 58, 192, 196, 238]);
    expect(dark).toBeGreaterThan(58);
    expect(dark).toBeLessThan(192);

    const light = inkThreshold([110, 140, 155, 169, 174, 181, 205, 211, 240]);
    expect(light).toBeGreaterThan(181);
    expect(light).toBeLessThan(205);
  });

  it('copes with sheets that are entirely blank or entirely full', () => {
    expect(inkThreshold([240, 245, 250])).toBeLessThan(240);
    expect(inkThreshold([40, 50, 60])).toBeGreaterThan(60);
  });
});

describe('rowsOfBlocks', () => {
  const block = (left: number, height: number): Quad => [
    { x: left, y: 0.1 },
    { x: left + 0.2, y: 0.1 },
    { x: left + 0.2, y: 0.1 + height },
    { x: left, y: 0.1 + height },
  ];

  it('gives all blocks the same rows, also if the photo is taken at an angle', () => {
    expect(rowsOfBlocks([block(0, 0.6), block(0.3, 0.57), block(0.6, 0.55)], 20)).toEqual([20, 20, 20]);
  });

  it('gives fewer rows to a block that is cut short', () => {
    expect(rowsOfBlocks([block(0, 0.58), block(0.3, 0.58), block(0.6, 0.44)], 29)).toEqual([29, 29, 22]);
  });
});
