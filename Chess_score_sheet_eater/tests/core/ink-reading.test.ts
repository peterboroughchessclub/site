import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CLASSES,
  INK_HEIGHT,
  INK_WIDTH,
  inkReading,
  mostLikelyText,
  POSITIONS,
  prepareInk,
  spellingChances,
} from '../../src/core/recognition/ink-reading';

/** Written by training/export.py: made-up scores, and what PyTorch's own CTC says of them. */
const fixture = JSON.parse(readFileSync('tests/fixtures/ctc.json', 'utf8')) as {
  alphabet: string;
  answers: Record<string, number>;
  scores: number[];
};

/** Scores of a model that is nearly sure of one class at each position, "-" being blank. */
function sureOf(path: string): Float32Array {
  const scores = new Float32Array(POSITIONS * CLASSES).fill(Math.log(0.001));
  path.padEnd(POSITIONS, '_').split('').forEach((char, position) => {
    scores[position * CLASSES + (char === '_' ? 0 : fixture.alphabet.indexOf(char) + 1)] = Math.log(0.97);
  });
  return scores;
}

describe('spellingChances', () => {
  it.each(Object.entries(fixture.answers))('agrees with PyTorch on %s', (text, answer) => {
    const chances = Float64Array.from(fixture.scores, Math.exp);
    expect(Math.log(spellingChances(chances)(text))).toBeCloseTo(answer, 2);
  });
});

describe('inkReading', () => {
  it('prefers what the model saw, then what looks nearly the same', () => {
    const reading = inkReading(sureOf('__NNN__f_33'));
    const [right, close, far] = ['Nf3', 'Nf6', 'Qxb8'].map((text) => reading.logLikelihood(text));
    expect(right).toBeGreaterThan(close ?? 0);
    expect(close).toBeGreaterThanOrEqual(far ?? 0);
    expect(right).toBeGreaterThan(reading.unrelated);
  });

  it('never makes a move impossible, even with characters the model does not know', () => {
    const reading = inkReading(sureOf('N_f_3'));
    expect(reading.logLikelihood('Kt-B3')).toBeGreaterThan(-20);
  });

  it('tells a doubled letter from a long one', () => {
    expect(mostLikelyText(sureOf('cc_c'))).toBe('cc');
    expect(mostLikelyText(sureOf('cccc'))).toBe('c');
  });
});

describe('prepareInk', () => {
  const cell = (ink: number) => {
    const data = new Uint8Array(288 * 128).fill(255);
    for (let y = 40; y < 88; y++) data.fill(ink, y * 288 + 130, y * 288 + 158);
    return { width: 288, height: 128, data };
  };

  it('gives paper 0 and ink 1, for a pencil as for a pen', () => {
    for (const ink of [10, 170]) {
      const input = prepareInk(cell(ink));
      expect(input).toHaveLength(INK_WIDTH * INK_HEIGHT);
      expect(input[0]).toBeCloseTo(0);
      expect(input[(INK_HEIGHT / 2) * INK_WIDTH + INK_WIDTH / 2]).toBeCloseTo(1);
    }
  });

  it('does not turn a blank cell into noise', () => {
    expect(Math.max(...prepareInk(cell(250)))).toBeLessThan(0.2);
  });
});
