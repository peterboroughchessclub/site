import { useState, type PointerEvent } from 'react';
import { showDay } from '../core/days';
import type { Ratings } from '../core/types';
import { HEIGHT, ratingLines, WIDTH } from './rating-lines';

/** A player's ratings over the months. Pointing at the graph, or the arrow keys, shows the numbers of one month. */
export function RatingChart({ ratings }: { ratings: Ratings[number] }) {
  const chart = ratingLines(ratings);
  const [chosen, setChosen] = useState<number | null>(null);
  if (!chart || chart.months.length < 2) return null;
  const { lines, levels, months, left, right } = chart;
  const current = chosen === null ? undefined : months[chosen];

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    setChosen(months.reduce((best, month, i) => (Math.abs(month.x - x) < Math.abs((months[best]?.x ?? 0) - x) ? i : best), 0));
  };
  const step = (by: number) => { setChosen((now) => Math.min(months.length - 1, Math.max(0, (now ?? months.length) + by))); };

  return (
    <figure className="chart card">
      <figcaption>
        {lines.map(({ kind, label, points }) => (
          <span key={kind}>
            <i className={kind} />{label}
            {current && <strong> {points.find(({ month }) => month === current.month)?.rating ?? '–'}</strong>}
          </span>
        ))}
        <span className="muted">{current ? showDay(current.month, 'month') : 'Point at the graph for the numbers'}</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`} tabIndex={0} role="img"
        aria-label={`Ratings from ${showDay(months[0]?.month ?? '', 'month')} to ${showDay(months.at(-1)?.month ?? '', 'month')}: ${lines.map(({ label, points }) => `${label} ${String(points[0]?.rating)} to ${String(points.at(-1)?.rating)}`).join(', ')}`}
        onPointerMove={point} onPointerDown={point} onPointerLeave={() => { setChosen(null); }} onBlur={() => { setChosen(null); }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          step(event.key === 'ArrowLeft' ? -1 : 1);
        }}
      >
        {levels.map(({ value, y }) => (
          <g key={value}>
            <line className="level" x1={left} x2={right} y1={y} y2={y} />
            <text x={left - 6} y={y + 4} textAnchor="end">{value}</text>
          </g>
        ))}
        <text x={left} y={HEIGHT - 6}>{showDay(months[0]?.month ?? '', 'month')}</text>
        <text x={right} y={HEIGHT - 6} textAnchor="end">{showDay(months.at(-1)?.month ?? '', 'month')}</text>
        {current && <line className="here" x1={current.x} x2={current.x} y1={8} y2={HEIGHT - 24} />}
        {lines.map(({ kind, points }) => (
          <g key={kind} className={kind}>
            <polyline points={points.map(({ x, y }) => `${String(x)},${String(y)}`).join(' ')} />
            {points.filter(({ month }, i) => i === points.length - 1 || month === current?.month).map(({ x, y, month }) => <circle key={month} cx={x} cy={y} r={4} />)}
          </g>
        ))}
      </svg>
    </figure>
  );
}
