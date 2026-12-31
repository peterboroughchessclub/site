import { describe, expect, it } from 'vitest';
import { findForm } from '../../src/core/scoresheet/find-form';

const [WIDTH, HEIGHT, ROWS] = [900, 1400, 27];
/** Seen at an angle, so that rows at the far end are lower: 36 pixels at the top, 54 at the bottom. */
const HEIGHTS = Array.from({ length: ROWS + 1 }, (_, line) => Math.round(80 + 36 * line + (line * line * 9) / ROWS));

/** Two blocks side by side. In the second, writing hides rules: all of some, and half of others. */
function draw(gone: readonly number[], halved: readonly number[]) {
  const horizontal = new Uint8Array(WIDTH * HEIGHT);
  const vertical = new Uint8Array(WIDTH * HEIGHT);
  for (const [block, left] of [100, 480].entries()) {
    HEIGHTS.forEach((y, line) => {
      if (block === 1 && gone.includes(line)) return;
      for (let x = left; x <= left + 280; x++) {
        const isHidden = block === 1 && halved.includes(line) && (x - left) % 60 < 28;
        if (!isHidden) horizontal[y * WIDTH + x] = 255;
      }
    });
    for (const x of [left, left + 140, left + 280]) {
      for (let y = HEIGHTS[0] ?? 0; y <= (HEIGHTS.at(-1) ?? 0); y++) vertical[y * WIDTH + x] = 255;
    }
  }
  const ink = horizontal.map((value, pixel) => value | (vertical[pixel] ?? 0));
  return { width: WIDTH, height: HEIGHT, horizontal, vertical, ink };
}

describe('findForm', () => {
  it.each([
    ['all rules are seen', [], []],
    ['writing hides several rules at the far end', [4, 5, 6, 8, 9], [0, 1, 2]],
  ])('counts the rows of a photo taken at an angle when %s', (_, gone, halved) => {
    const found = findForm(draw(gone, halved));
    expect(found?.form.blocks.map(({ rows }) => rows)).toEqual([ROWS, ROWS]);
    found?.corners.forEach(([topLeft, , , bottomLeft]) => {
      expect(Math.abs(topLeft.y - (HEIGHTS[0] ?? 0))).toBeLessThan(18);
      expect(Math.abs(bottomLeft.y - (HEIGHTS.at(-1) ?? 0))).toBeLessThan(18);
    });
  });
});
