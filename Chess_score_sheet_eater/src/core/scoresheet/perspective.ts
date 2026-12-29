/**
 * Perspective transforms (homographies). A flat page photographed at an angle is
 * related to the page seen straight on by a 3x3 matrix, stored here row by row.
 */
import type { Point } from './layout';

export type Matrix3 = readonly number[];

export function applyTransform(m: Matrix3, { x, y }: Point): Point {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 1] = m;
  const w = g * x + h * y + i;
  return { x: (a * x + b * y + c) / w, y: (d * x + e * y + f) / w };
}

/** The transform `second` after `first`. */
export function compose(second: Matrix3, first: Matrix3): Matrix3 {
  const at = (m: Matrix3, row: number, column: number) => m[row * 3 + column] ?? 0;
  return Array.from({ length: 9 }, (_, index) => {
    const row = Math.floor(index / 3);
    const column = index % 3;
    let sum = 0;
    for (let k = 0; k < 3; k++) sum += at(second, row, k) * at(first, k, column);
    return sum;
  });
}

/**
 * Finds the transform taking each `from` point to its `to` point. Four pairs fix it
 * exactly; with more, it is the best fit, so errors in single points average out.
 * Returns null if the points cannot determine a transform (for example, all in a line).
 */
export function fitTransform(from: readonly Point[], to: readonly Point[]): Matrix3 | null {
  if (from.length < 4 || from.length !== to.length) return null;

  // Working with coordinates near 0 to 1 keeps the arithmetic accurate.
  const normaliseFrom = normaliser(from);
  const normaliseTo = normaliser(to);

  // Each pair gives two linear equations in the eight unknowns (the ninth is fixed
  // at 1). `system` accumulates the least-squares normal equations.
  const system = Array.from({ length: 8 }, () => new Array<number>(9).fill(0));
  const addEquation = (coefficients: readonly number[], value: number) => {
    const full = [...coefficients, value];
    system.forEach((row, i) => {
      full.forEach((entry, j) => {
        row[j] = (row[j] ?? 0) + (coefficients[i] ?? 0) * entry;
      });
    });
  };
  from.forEach((source, index) => {
    const target = to[index];
    if (!target) return;
    const { x, y } = applyTransform(normaliseFrom, source);
    const { x: u, y: v } = applyTransform(normaliseTo, target);
    addEquation([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    addEquation([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  });

  const solution = solve(system);
  if (!solution) return null;
  const undo = invertNormaliser(normaliseTo);
  return compose(undo, compose([...solution, 1], normaliseFrom));
}

function normaliser(points: readonly Point[]): Matrix3 {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const size = Math.max(Math.max(...xs) - left, Math.max(...ys) - top) || 1;
  return [1 / size, 0, -left / size, 0, 1 / size, -top / size, 0, 0, 1];
}

function invertNormaliser([scale = 1, , left = 0, , , top = 0]: Matrix3): Matrix3 {
  return [1 / scale, 0, -left / scale, 0, 1 / scale, -top / scale, 0, 0, 1];
}

/** Gaussian elimination on rows of [coefficients..., value]. */
function solve(rows: number[][]): number[] | null {
  const size = rows.length;
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(rows[row]?.[column] ?? 0) > Math.abs(rows[pivot]?.[column] ?? 0)) pivot = row;
    }
    const pivotRow = rows[pivot];
    const current = rows[column];
    if (!pivotRow || !current || Math.abs(pivotRow[column] ?? 0) < 1e-10) return null;
    rows[pivot] = current;
    rows[column] = pivotRow;

    const divisor = pivotRow[column] ?? 1;
    for (let k = column; k <= size; k++) pivotRow[k] = (pivotRow[k] ?? 0) / divisor;
    rows.forEach((row, index) => {
      const factor = row[column] ?? 0;
      if (index === column || factor === 0) return;
      for (let k = column; k <= size; k++) row[k] = (row[k] ?? 0) - factor * (pivotRow[k] ?? 0);
    });
  }
  return rows.map((row) => row[size] ?? 0);
}
