/** Runs the real OpenCV pipeline on a scoresheet drawn by the test, so the truth is known. */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  choiceOf,
  FORMS,
  lineCount,
  moveNumber,
  movesOnly,
  otherForm,
  type BlockForm,
  type Form,
  type Point,
  type Quad,
} from '../../src/core/scoresheet/layout';
import { ScoresheetPipeline, type GrayImage } from '../../src/services/scoresheet/pipeline';
import { loadOpenCv } from './load-opencv';

const WIDTH = 900;
const HEIGHT = 1600;
const LAST_MOVE = 34;

/** The rows of all blocks are equally high, so a shorter one ends sooner. */
const bottomOf = (form: Form) => Math.max(...form.blocks.map(lineCount)) - 1;

/** Where a point of a block ends up: tilted, narrowing towards the top, and curled. */
function place(form: Form, block: number, u: number, v: number, filled = 0.88): Point {
  const spacing = 1.02 / form.blocks.length;
  const across = (block + u * filled) * spacing - 0.49;
  // True perspective: the far end is narrower, and its rows are also closer together.
  const scale = 1 / (1 / 0.9 + v * (1 - 1 / 0.9));
  const x = across * 760 * scale;
  const y = ((scale - 0.9) / 0.1) * 900;
  const angle = 0.07;
  return {
    x: 440 + x * Math.cos(angle) - y * Math.sin(angle) + 5 * Math.sin(v * 5),
    y: 380 + x * Math.sin(angle) + y * Math.cos(angle) + 8 * Math.sin(v * 4 + across * 3),
  };
}

type OpenCv = Awaited<ReturnType<typeof loadOpenCv>>;

/** @param filled how much of its room each block takes; with 1 they make one table */
function drawSheet(cv: OpenCv, form: Form, filled?: number, hasDiagram = false): GrayImage {
  const bottom = bottomOf(form);
  const size = Math.min(0.7, 18 / bottom);
  const image = new cv.Mat(HEIGHT, WIDTH, cv.CV_8UC1, new cv.Scalar(225));
  const black = new cv.Scalar(30);
  const line = (block: number, from: [number, number], to: [number, number]) => {
    const steps = 30;
    const at = (i: number) => {
      const t = i / steps;
      const { x, y } = place(
        form,
        block,
        from[0] + (to[0] - from[0]) * t,
        from[1] + (to[1] - from[1]) * t,
        filled,
      );
      return new cv.Point(Math.round(x), Math.round(y));
    };
    for (let i = 0; i < steps; i++) cv.line(image, at(i), at(i + 1), black, 2);
  };
  const write = (text: string, block: number, u: number, v: number) => {
    const { x, y } = place(form, block, u, v, filled);
    const origin = new cv.Point(Math.round(x), Math.round(y));
    cv.putText(image, text, origin, cv.FONT_HERSHEY_SIMPLEX, size, black, size > 0.5 ? 2 : 1);
  };
  form.blocks.forEach((own, block) => {
    const last = lineCount(own) - 1;
    for (let row = own.firstRule; row <= last; row++) line(block, [0, row / bottom], [1, row / bottom]);
    for (const { at, ruled } of own.columns) if (ruled) line(block, [at, 0], [at, last / bottom]);
    for (let row = 0; row < own.rows; row++) {
      const number = moveNumber(form, block, row);
      const v = (row + own.firstMove + 0.75) / bottom;
      // Printed numbers, where the form has a column for them.
      if (own.white > 0) write(String(number), block, 0.02, v);
      if (number > LAST_MOVE) continue;
      for (const left of [own.white, own.black]) write('Nf3', block, (own.columns[left]?.at ?? 0) + 0.08, v);
    }
  });
  if (hasDiagram) {
    // An empty chessboard in the room below the last block, as on the form by Chess & Bridge.
    const block = form.blocks.length - 1;
    const top = lineCount(form.blocks[block] as BlockForm) - 1;
    for (let square = 0; square < 64; square++) {
      const [row, column] = [square >> 3, square % 8];
      if ((row + column) % 2 === 0) continue;
      const corner = (u: number, v: number) => {
        const { x, y } = place(form, block, (column + u) / 8, (top + (row + v) * 0.86) / bottom, filled);
        return [Math.round(x), Math.round(y)];
      };
      const points = cv.matFromArray(4, 1, cv.CV_32SC2, [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)].flat());
      cv.fillConvexPoly(image, points, new cv.Scalar(120));
      points.delete();
    }
  }
  const data = new Uint8Array(image.data);
  image.delete();
  // A shadow falling across the lower right, dark enough to defeat a single threshold.
  data.forEach((value, i) => {
    const x = i % WIDTH;
    const y = Math.floor(i / WIDTH);
    const shade = 1 - 0.65 / (1 + Math.exp(-(x + y - 1500) / 60));
    data[i] = value * shade;
  });
  return { width: WIDTH, height: HEIGHT, data };
}

describe.each(FORMS)('ScoresheetPipeline on $name', { timeout: 30_000 }, (form) => {
  let cv: OpenCv;
  beforeAll(async () => {
    cv = await loadOpenCv();
  });

  it('finds the grid through tilt, curl and shadow', () => {
    const pipeline = new ScoresheetPipeline(cv);
    const { reading } = pipeline.open(drawSheet(cv, form));
    pipeline.close();

    expect(reading.detected).toBe(true);
    expect(reading.form.id).toBe(form.id);
    const bottom = bottomOf(form);
    const errors = reading.blocks.flatMap((block, index) =>
      block.nodes.flatMap((row, line) =>
        row.map((node, column) => {
          const actual = place(form, index, form.blocks[index]?.columns[column]?.at ?? 0, line / bottom);
          return Math.hypot(node.x * WIDTH - actual.x, node.y * HEIGHT - actual.y);
        }),
      ),
    );
    expect(Math.max(...errors)).toBeLessThan(6);

    const written = reading.cells.filter((cell) => cell.written);
    expect(reading.cells).toHaveLength(2 * form.blocks.reduce((sum, { rows }) => sum + rows, 0));
    expect(reading.cells.at(-1)?.number).toBe(moveNumber(form, form.blocks.length - 1, (form.blocks.at(-1)?.rows ?? 0) - 1));
    expect(written).toHaveLength(LAST_MOVE * 2);
    expect(Math.max(...written.map((cell) => cell.number))).toBe(LAST_MOVE);
  });

  it('says so when there is no grid, then works from corners placed by hand', () => {
    const pipeline = new ScoresheetPipeline(cv);
    const blank = new Uint8Array(WIDTH * HEIGHT).fill(200);
    const { reading } = pipeline.open({ width: WIDTH, height: HEIGHT, data: blank });
    expect(reading.detected).toBe(false);
    expect(reading.blocks).toHaveLength(FORMS[0].blocks.length);

    pipeline.open(drawSheet(cv, form));
    const nearly = (block: number, u: number, v: number) => {
      const { x, y } = place(form, block, u, v);
      return { x: (x + 6) / WIDTH, y: (y - 6) / HEIGHT };
    };
    const top = (form.blocks[0]?.top ?? 0) / bottomOf(form);
    const adjusted = pipeline.adjust(
      choiceOf(form),
      form.blocks.map((_, block) => [
        nearly(block, 0, top),
        nearly(block, 1, top),
        nearly(block, 1, 1),
        nearly(block, 0, 1),
      ]),
    );
    pipeline.close();
    expect(adjusted.cells.filter((cell) => cell.written)).toHaveLength(LAST_MOVE * 2);
  });
});

const block = (rows: number, own: Partial<BlockForm>): BlockForm => ({
  rows,
  columns: [0, 0.14, 0.57, 1].map((at) => ({ at, ruled: true })),
  white: 1,
  black: 2,
  firstMove: 1,
  firstRule: 0,
  top: 0,
  ...own,
});
/** White and Black with one rule between them, and no rule above the first row. */
const OPEN = {
  columns: [0, 0.5, 1].map((at) => ({ at, ruled: at === 0.5 })),
  white: 0,
  black: 1,
  firstMove: 0,
  firstRule: 1,
};
/** Closed, without numbers or a header. */
const PLAIN = { ...OPEN, columns: [0, 0.5, 1].map((at) => ({ at, ruled: true })), firstRule: 0 };

describe.each([
  { name: 'four narrow blocks', blocks: [1, 2, 3, 4].map(() => block(15, {})), filled: 0.9 },
  { name: 'one table with everything', blocks: [1, 2, 3].map(() => block(25, {})), filled: 1 },
  { name: 'open sides and a short last block', blocks: [29, 29, 22].map((rows) => block(rows, OPEN)), filled: 0.8 },
  { name: 'a chessboard below the last block', blocks: [29, 29, 22].map((rows) => block(rows, OPEN)), filled: 0.8, hasDiagram: true },
  { name: 'two tall blocks without numbers', blocks: [40, 40].map((rows) => block(rows, PLAIN)), filled: 0.85 },
  { name: 'a single block', blocks: [block(35, {})], filled: 0.6 },
])('ScoresheetPipeline on an unknown form with $name', { timeout: 30_000 }, ({ blocks, filled, hasDiagram }) => {
  it('works out the blocks, rows and columns', async () => {
    const pipeline = new ScoresheetPipeline(await loadOpenCv());
    const form = otherForm(blocks);
    const { reading } = pipeline.open(drawSheet(await loadOpenCv(), form, filled, hasDiagram));
    pipeline.close();

    expect(reading.detected).toBe(true);
    expect(reading.form.blocks.map(({ rows }) => rows)).toEqual(blocks.map(({ rows }) => rows));
    // Wherever the found form starts, its moves have to be where the drawn ones are.
    const errors = reading.blocks.flatMap(({ nodes }, index) => {
      const [drawn, found] = [blocks[index], reading.form.blocks[index]];
      if (!drawn || !found) return [Infinity];
      return Array.from({ length: drawn.rows }, (_, row) => {
        const { x, y } = place(form, index, drawn.columns[drawn.black]?.at ?? 0, (drawn.firstMove + row + 1) / bottomOf(form), filled);
        const node = nodes[found.firstMove + row + 1]?.[found.black];
        return node ? Math.hypot(node.x * WIDTH - x, node.y * HEIGHT - y) : Infinity;
      });
    });
    expect(Math.max(...errors)).toBeLessThan(7);
    expect(reading.cells.filter((cell) => cell.written).map(({ number }) => number).at(-1)).toBe(LAST_MOVE);
    // Moving a block by hand starts from the same moves.
    expect(movesOnly(reading.form.blocks[0] ?? block(1, {})).rows).toBe(blocks[0]?.rows);
  });
});

describe('The pictures of cells', { timeout: 30_000 }, () => {
  it('are wider where the cells are, so that the writing is not squeezed', async () => {
    const cv = await loadOpenCv();
    const pipeline = new ScoresheetPipeline(cv);
    const widths = (form: Form) => new Set(pipeline.open(drawSheet(cv, form)).reading.cells.map(({ image }) => image.width));
    expect(widths(FORMS[0])).toEqual(new Set([288]));
    expect(widths(otherForm([40, 40].map((rows) => block(rows, PLAIN))))).toEqual(new Set([450]));
    pipeline.close();
  });
});

describe('ScoresheetPipeline with corners placed by hand', { timeout: 30_000 }, () => {
  it('lets people choose which row is the first', async () => {
    const pipeline = new ScoresheetPipeline(await loadOpenCv());
    const { reading } = pipeline.open(drawSheet(await loadOpenCv(), FORMS[0]));
    const forms = reading.form.blocks.map(movesOnly);
    /** From one row to another, both counted from the first move. */
    const corners = (from: number, to: number) =>
      reading.blocks.map(({ nodes }, index): Quad => {
        const { white, black, firstMove } = blockAt(index);
        const at = (row: number, column: number) => {
          // Not quite on the line, as with a finger.
          const { x, y } = nodes[firstMove + row]?.[column] ?? { x: NaN, y: NaN };
          return { x: x + 0.002, y: y - 0.003 };
        };
        return [at(from, white), at(from, black + 1), at(to, black + 1), at(to, white)];
      });
    const blockAt = (index: number) => reading.form.blocks[index] ?? block(1, {});
    const lineAt = (index: number, row: number) => {
      const { white, firstMove } = blockAt(index);
      return reading.blocks[index]?.nodes[firstMove + row]?.[white]?.y;
    };

    const later = pipeline.adjust(forms.map((form) => ({ ...form, rows: 18 })), corners(2, 20));
    later.blocks.forEach((own, index) => expect(own.corners[0].y).toBeCloseTo(lineAt(index, 2) ?? NaN, 2));
    // Dragged back over the first row, it stays there.
    const again = pipeline.adjust(forms, corners(0, 20));
    pipeline.close();
    again.blocks.forEach((own, index) => {
      expect(own.corners[0].y).toBeCloseTo(lineAt(index, 0) ?? NaN, 2);
      expect(own.found).toBeGreaterThan(0.8);
    });
    expect(again.cells.map((cell) => cell.written)).toEqual(reading.cells.map((cell) => cell.written));
  });
});

describe('ScoresheetPipeline when the blocks do not stand apart', { timeout: 30_000 }, () => {
  const [form] = FORMS;

  async function read(change: (photo: GrayImage) => GrayImage) {
    const cv = await loadOpenCv();
    const pipeline = new ScoresheetPipeline(cv);
    const { reading } = pipeline.open(change(drawSheet(cv, form)));
    pipeline.close();
    return reading;
  }

  it('finds a block that runs off the photo from the ones beside it', async () => {
    const width = 720;
    const reading = await read((photo) => {
      const data = new Uint8Array(width * HEIGHT);
      for (let y = 0; y < HEIGHT; y++) {
        data.set(photo.data.subarray(y * WIDTH, y * WIDTH + width), y * width);
      }
      return { width, height: HEIGHT, data };
    });
    expect(reading.detected).toBe(true);
    // The writing ends in the second block, so none of it is missing.
    expect(reading.cells.filter((cell) => cell.written)).toHaveLength(LAST_MOVE * 2);
  });

  it('separates two blocks joined by a line in the artwork', async () => {
    const reading = await read((photo) => {
      const from = place(form, 1, 0.9, 0.4);
      const to = place(form, 2, 0.1, 0.4);
      for (let x = Math.round(from.x); x < to.x; x++) {
        for (let y = 0; y < 3; y++) photo.data[(Math.round(from.y) + y) * WIDTH + x] = 30;
      }
      return photo;
    });
    expect(reading.detected).toBe(true);
    expect(reading.cells.filter((cell) => cell.written)).toHaveLength(LAST_MOVE * 2);
  });
});