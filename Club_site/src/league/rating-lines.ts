import type { RatingKind, Ratings } from '../core/types';

export const RATING_KINDS: { kind: RatingKind; label: string }[] = [
  { kind: 'STANDARD', label: 'Standard' },
  { kind: 'RAPID', label: 'Rapid' },
  { kind: 'BLITZ', label: 'Blitz' },
];

export const WIDTH = 680;
export const HEIGHT = 200;
const EDGE = { left: 42, right: 14, top: 12, bottom: 24 };

export interface Point {
  x: number;
  y: number;
  month: string;
  rating: number;
}

/** Where everything in the rating graph goes. Null without ratings. */
export function ratingLines(ratings: Ratings[number]) {
  const lines = RATING_KINDS.flatMap(({ kind, label }) => (ratings[kind]?.length ? [{ kind, label, months: ratings[kind] }] : []));
  const all = lines.flatMap(({ months }) => months);
  if (all.length === 0) return null;

  const values = all.map(([, rating]) => rating);
  const [least, most] = [Math.min(...values), Math.max(...values)];
  // Room above and below. With a single value the line runs through the middle.
  const room = Math.max((most - least) * 0.15, 10);
  const days = all.map(([month]) => Date.parse(month));
  const [first, last] = [Math.min(...days), Math.max(...days)];
  const x = (month: string) => round(EDGE.left + (WIDTH - EDGE.left - EDGE.right) * (last === first ? 0.5 : (Date.parse(month) - first) / (last - first)));
  const y = (rating: number) => round(EDGE.top + (HEIGHT - EDGE.top - EDGE.bottom) * (1 - (rating - least + room) / (most - least + 2 * room)));

  const months = [...new Set(all.map(([month]) => month))].sort();
  return {
    lines: lines.map(({ kind, label, months: own }) => ({
      kind, label, points: own.map(([month, rating]): Point => ({ x: x(month), y: y(rating), month, rating })),
    })),
    levels: [...new Set([least, Math.floor((least + most) / 2), most])].map((value) => ({ value, y: y(value) })),
    months: months.map((month) => ({ month, x: x(month) })),
    left: EDGE.left,
    right: WIDTH - EDGE.right,
  };
}

const round = (value: number) => Math.round(value * 10) / 10;
