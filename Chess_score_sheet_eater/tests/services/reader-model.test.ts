/** Loads the real model file, so that a wrong or half-written export cannot go unnoticed. */
import { describe, expect, it } from 'vitest';
import { readWithModel } from '../../measure/model';
import { inkReading, mostLikelyText } from '../../src/core/recognition/ink-reading';
import type { GrayImage } from '../../src/core/scoresheet/image';

type Point = readonly [number, number];

/** Draws thick strokes on a blank cell. */
function draw(strokes: readonly (readonly Point[])[]): GrayImage {
  const [width, height] = [288, 128];
  const data = new Uint8Array(width * height).fill(255);
  const dot = (cx: number, cy: number) => {
    for (let y = -3; y <= 3; y++) {
      for (let x = -3; x <= 3; x++) {
        if (x * x + y * y <= 10) data[(Math.round(cy) + y) * width + Math.round(cx) + x] = 20;
      }
    }
  };
  for (const stroke of strokes) {
    stroke.slice(1).forEach(([toX, toY], index) => {
      const [fromX, fromY] = stroke[index] ?? [toX, toY];
      for (let t = 0; t <= 1; t += 0.01) dot(fromX + (toX - fromX) * t, fromY + (toY - fromY) * t);
    });
  }
  return { width, height, data };
}

describe('the handwriting model', () => {
  it('reads nothing in an empty cell', async () => {
    const [scores] = await readWithModel([draw([])]);
    expect(mostLikelyText(scores ?? new Float32Array())).toBe('');
  });

  it('reads castling, drawn with straight lines', async () => {
    const circle = (cx: number): Point[] =>
      Array.from({ length: 25 }, (_, i) => [
        cx + 18 * Math.cos((i / 12) * Math.PI),
        64 + 24 * Math.sin((i / 12) * Math.PI),
      ]);
    const cell = draw([circle(90), [[125, 64], [155, 64]], circle(190)]);
    const [scores] = await readWithModel([cell]);
    const reading = inkReading(scores ?? new Float32Array());
    for (const other of ['e4', 'Qd1', 'O-O-O', 'c6']) {
      expect(reading.logLikelihood('O-O')).toBeGreaterThan(reading.logLikelihood(other));
    }
  });
});
