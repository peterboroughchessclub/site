/** Measures a recogniser against cells whose correct move is known. */

export interface CellResult {
  readonly scores: readonly number[];
  /** Where the correct move is in `scores`. */
  readonly correct: number;
}

export interface Accuracy {
  readonly cells: number;
  /** How often the correct move scored best, and among the best three, from 0 to 1. */
  readonly top1: number;
  readonly top3: number;
  /** What random guessing among the legal moves would achieve. */
  readonly chance1: number;
  readonly chance3: number;
  /** The typical probability given to the correct move. This is what Stage 5 will use. */
  readonly confidence: number;
}

export function measure(results: readonly CellResult[]): Accuracy {
  return {
    cells: results.length,
    top1: average(results.map((result) => chanceInTop(result, 1))),
    top3: average(results.map((result) => chanceInTop(result, 3))),
    chance1: average(results.map(({ scores }) => 1 / scores.length)),
    chance3: average(results.map(({ scores }) => Math.min(1, 3 / scores.length))),
    // Averaging logarithms, so that one confident mistake counts heavily, as it should.
    confidence: Math.exp(average(results.map((result) => Math.log(probabilityOfCorrect(result))))),
  };
}

/**
 * The chance that the correct move is in the best `size`, if ties are broken at random.
 * A recogniser that gives every move the same score must not be counted as right.
 */
export function chanceInTop({ scores, correct }: CellResult, size: number): number {
  const own = scores[correct];
  if (own === undefined) throw new RangeError('The correct move is not among the scores');
  const better = scores.filter((score) => score > own).length;
  const tied = scores.filter((score) => score === own).length;
  return Math.min(1, Math.max(0, (size - better) / tied));
}

/** Scales the scores so that all the legal moves together have a probability of 1. */
export function probabilityOfCorrect({ scores, correct }: CellResult): number {
  const best = Math.max(...scores);
  const total = scores.reduce((sum, score) => sum + Math.exp(score - best), 0);
  return Math.exp((scores[correct] ?? -Infinity) - best) / total;
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
