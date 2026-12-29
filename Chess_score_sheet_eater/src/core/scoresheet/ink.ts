/** Tells written cells from blank ones. Pixel values run from 0 (black) to 255 (white). */

/** How dark the darkest 2% of a cell is. One pen stroke is enough to lower it. */
export function darkness(pixels: Uint8Array): number {
  const sorted = Uint8Array.from(pixels).sort();
  return sorted[Math.floor(sorted.length * 0.02)] ?? 255;
}

/** Below this is certainly ink; above the upper limit is certainly bare paper. */
const SURELY_INK = 130;
const SURELY_BLANK = 220;

/**
 * Finds the value that separates ink from faint printed artwork on one sheet.
 *
 * No fixed number suits every pen, but on any one sheet the written cells and the blank
 * cells form two groups, so this puts the line in the middle of the widest gap.
 */
export function inkThreshold(cells: readonly number[]): number {
  const between = cells.filter((value) => value > SURELY_INK && value < SURELY_BLANK);
  const sorted = [SURELY_INK, ...between.sort((a, b) => a - b), SURELY_BLANK];
  let widest = 0;
  let threshold = (SURELY_INK + SURELY_BLANK) / 2;
  for (let i = 1; i < sorted.length; i++) {
    const low = sorted[i - 1] ?? 0;
    const high = sorted[i] ?? 0;
    if (high - low > widest) {
      widest = high - low;
      threshold = (low + high) / 2;
    }
  }
  return threshold;
}
