/** Runs the real OpenCV pipeline on a scoresheet drawn by the test, so the truth is known. */
import { beforeAll, describe, expect, it } from 'vitest';
import { FORMS, lineCount, moveNumber, type Form, type Point } from '../../src/core/scoresheet/layout';
import { ScoresheetPipeline, type GrayImage } from '../../src/services/scoresheet/pipeline';
import { loadOpenCv } from './load-opencv';

const WIDTH = 900;
const HEIGHT = 1600;
const LAST_MOVE = 34;

/** Where a point of a block ends up: tilted, narrowing towards the top, and curled. */
function place(form: Form, block: number, u: number, v: number): Point {
  const spacing = 1.02 / form.blocks;
  const across = (block + u * 0.88) * spacing - 0.49;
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

function drawSheet(cv: OpenCv, form: Form): GrayImage {
  const bottom = lineCount(form) - 1;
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
      );
      return new cv.Point(Math.round(x), Math.round(y));
    };
    for (let i = 0; i < steps; i++) cv.line(image, at(i), at(i + 1), black, 2);
  };
  for (let block = 0; block < form.blocks; block++) {
    for (let row = form.firstRule; row <= bottom; row++) {
      line(block, [0, row / bottom], [1, row / bottom]);
    }
    for (const { at, ruled } of form.columns) if (ruled) line(block, [at, 0], [at, 1]);
  }
  for (let number = 1; number <= LAST_MOVE; number++) {
    const block = Math.floor((number - 1) / form.rows);
    const v = (((number - 1) % form.rows) + form.firstMove + 0.75) / bottom;
    for (const left of [form.white, form.black]) {
      const { x, y } = place(form, block, (form.columns[left]?.at ?? 0) + 0.08, v);
      const origin = new cv.Point(Math.round(x), Math.round(y));
      cv.putText(image, 'Nf3', origin, cv.FONT_HERSHEY_SIMPLEX, 0.7, black, 2);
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
    const bottom = lineCount(form) - 1;
    const errors = reading.blocks.flatMap((block, index) =>
      block.nodes.flatMap((row, line) =>
        row.map((node, column) => {
          const actual = place(form, index, form.columns[column]?.at ?? 0, line / bottom);
          return Math.hypot(node.x * WIDTH - actual.x, node.y * HEIGHT - actual.y);
        }),
      ),
    );
    expect(Math.max(...errors)).toBeLessThan(6);

    const written = reading.cells.filter((cell) => cell.written);
    expect(reading.cells).toHaveLength(2 * form.blocks * form.rows);
    expect(reading.cells.at(-1)?.number).toBe(moveNumber(form, form.blocks - 1, form.rows - 1));
    expect(written).toHaveLength(LAST_MOVE * 2);
    expect(Math.max(...written.map((cell) => cell.number))).toBe(LAST_MOVE);
  });

  it('says so when there is no grid, then works from corners placed by hand', () => {
    const pipeline = new ScoresheetPipeline(cv);
    const blank = new Uint8Array(WIDTH * HEIGHT).fill(200);
    const { reading } = pipeline.open({ width: WIDTH, height: HEIGHT, data: blank });
    expect(reading.detected).toBe(false);
    expect(reading.blocks).toHaveLength(FORMS[0].blocks);

    pipeline.open(drawSheet(cv, form));
    const nearly = (block: number, u: number, v: number) => {
      const { x, y } = place(form, block, u, v);
      return { x: (x + 6) / WIDTH, y: (y - 6) / HEIGHT };
    };
    const top = form.firstRule / (lineCount(form) - 1);
    const blocks = Array.from({ length: form.blocks }, (_, block) => block);
    const adjusted = pipeline.adjust(
      form.id,
      blocks.map((block) => [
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