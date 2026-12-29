/**
 * Works out which cells of two scoresheets of one game belong together.
 *
 * Usually that is simply the same number on both. But a player who forgets a move, or
 * writes one twice, is out of step from then on. So this lines the sheets up like two
 * versions of a text, where one may have a line that the other lacks.
 */

/** The cell on each sheet, or null where that sheet has none for this move. */
export type CellPair = readonly [number | null, number | null];

const SAME = 2;
const DIFFERENT = 0;
/** Being out of step must pay for itself: it takes a few moves that match only that way. */
const SKIPPED = -3;

/** @param first the move read in each cell of a sheet, or null if none was */
export function pairCells(
  first: readonly (string | null)[],
  second: readonly (string | null)[],
): CellPair[] {
  // best[i][j] is the best score for everything from cell i and cell j onwards.
  const best = Array.from({ length: first.length + 1 }, () => new Float64Array(second.length + 1));
  const at = (i: number, j: number) => best[i]?.[j] ?? 0;
  const together = (i: number, j: number) =>
    at(i + 1, j + 1) + (first[i] != null && first[i] === second[j] ? SAME : DIFFERENT);

  for (let i = first.length - 1; i >= 0; i--) {
    const row = best[i];
    if (!row) continue;
    for (let j = second.length - 1; j >= 0; j--) {
      row[j] = Math.max(together(i, j), at(i + 1, j) + SKIPPED, at(i, j + 1) + SKIPPED);
    }
  }

  const pairs: CellPair[] = [];
  let i = 0;
  let j = 0;
  while (i < first.length && j < second.length) {
    const score = at(i, j);
    if (score === together(i, j)) pairs.push([i++, j++]);
    else if (score === at(i + 1, j) + SKIPPED) pairs.push([i++, null]);
    else pairs.push([null, j++]);
  }
  // One player often stops writing before the other.
  while (i < first.length) pairs.push([i++, null]);
  while (j < second.length) pairs.push([null, j++]);
  return pairs;
}

/** Cell 5 with cell 5, and so on. */
export function pairInOrder(first: number, second: number): CellPair[] {
  return Array.from({ length: Math.max(first, second) }, (_, index): CellPair => [
    index < first ? index : null,
    index < second ? index : null,
  ]);
}
