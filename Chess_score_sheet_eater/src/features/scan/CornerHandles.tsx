import type { KeyboardEvent, PointerEvent, RefObject } from 'react';
import type { Point, Quad } from '../../core/scoresheet/layout';
import styles from './GridOverlay.module.css';

interface CornerHandlesProps {
  /** The element that shows the whole photo. Corners are fractions of its size. */
  frame: RefObject<HTMLElement | null>;
  corners: Quad;
  /** While a corner moves. */
  onMove: (corners: Quad) => void;
  /** When it has arrived. */
  onDone: (corners: Quad) => void;
}

const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** Four corners on a photo, moved by dragging or with the arrow keys. */
export function CornerHandles({ frame, corners, onMove, onDone }: CornerHandlesProps) {
  function handlePointerMove(event: PointerEvent, corner: number) {
    const box = frame.current?.getBoundingClientRect();
    if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    onMove(
      replaceCorner(corners, corner, {
        x: clamp((event.clientX - box.left) / box.width),
        y: clamp((event.clientY - box.top) / box.height),
      }),
    );
  }

  function handleKeyDown(event: KeyboardEvent, corner: number, { x, y }: Point) {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.01 : 0.002;
    const moved = replaceCorner(corners, corner, { x: clamp(x + arrow.x * step), y: clamp(y + arrow.y * step) });
    onMove(moved);
    onDone(moved);
  }

  return corners.map((point, corner) => (
    <button
      key={corner}
      type="button"
      className={styles.handle}
      style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
      aria-label={`${CORNERS[corner]} corner. Move with the arrow keys.`}
      // Capture keeps the drag going when the pointer slips off the small handle.
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => handlePointerMove(event, corner)}
      onPointerUp={() => onDone(corners)}
      onKeyDown={(event) => handleKeyDown(event, corner, point)}
    />
  ));
}

/** Corners may lie a little outside the photo, where the sheet was cut off. */
function clamp(value: number): number {
  return Math.min(Math.max(value, -0.08), 1.08);
}

function replaceCorner([a, b, c, d]: Quad, corner: number, to: Point): Quad {
  return [corner === 0 ? to : a, corner === 1 ? to : b, corner === 2 ? to : c, corner === 3 ? to : d];
}

export function toPoints(points: readonly Point[]): string {
  return points.map(({ x, y }) => `${x},${y}`).join(' ');
}
