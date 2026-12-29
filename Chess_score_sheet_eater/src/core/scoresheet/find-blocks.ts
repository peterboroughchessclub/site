/** Picks out the blocks of moves from all the line-like shapes in a photo. */
import type { Quad } from './layout';

/** A connected group of ruled lines. */
export interface Shape {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly corners: Quad;
}

/** The shapes that could be a single block, from largest to smallest. */
export function blockLike(shapes: readonly Shape[], imageHeight: number): Shape[] {
  return shapes
    .filter(({ height }) => height > imageHeight * 0.15)
    .filter(({ width, height }) => height > width * 1.5 && height < width * 6)
    .sort((a, b) => b.width * b.height - a.width * a.height);
}
/**
 * The blocks are the only things in the picture that come as a set of large, tall shapes
 * of about the same size, side by side. Returns `count` of them from left to right, or null.
 */
export function findBlocks(
  shapes: readonly Shape[],
  imageHeight: number,
  count: number,
): Shape[] | null {
  const candidates = blockLike(shapes, imageHeight).slice(0, 10);


  // Candidates run from largest to smallest, so the first match is the largest.
  for (const first of candidates) {
    const similar = candidates.filter((other) => isSimilar(first, other)).slice(0, count);
    if (similar.length === count) {
      const ordered = similar.sort((a, b) => a.left - b.left);
      if (ordered.every((shape, index) => isRightOf(shape, ordered[index - 1]))) return ordered;
    }
  }
  return null;
}

function isSimilar(a: Shape, b: Shape): boolean {
  const ratio = (x: number, y: number) => Math.min(x, y) / Math.max(x, y);
  return (
    ratio(a.height, b.height) > 0.75 &&
    ratio(a.width, b.width) > 0.65 &&
    Math.abs(a.top - b.top) < a.height * 0.35
  );
}

/** Tilted blocks have overlapping bounding boxes, so this compares their centres. */
function isRightOf(shape: Shape, previous: Shape | undefined): boolean {
  if (!previous) return true;
  const centre = ({ left, width }: Shape) => left + width / 2;
  return centre(shape) - centre(previous) > previous.width * 0.6;
}
