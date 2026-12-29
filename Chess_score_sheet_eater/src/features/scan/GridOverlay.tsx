import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from '../../components/Button';
import {
  FORMS,
  moveRange,
  type Form,
  type FormId,
  type Point,
  type Quad,
} from '../../core/scoresheet/layout';
import type { SheetBlock } from '../../services/scoresheet/pipeline';
import styles from './GridOverlay.module.css';

interface GridOverlayProps {
  photo: Blob;
  form: Form;
  blocks: readonly SheetBlock[];
  startAdjusting: boolean;
  onAdjust: (corners: readonly Quad[]) => void;
  onChooseForm: (form: FormId) => void;
}

const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** The photo with the detected grid on top, and corners that can be dragged. */
export function GridOverlay({
  photo,
  form,
  blocks,
  startAdjusting,
  onAdjust,
  onChooseForm,
}: GridOverlayProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [adjusting, setAdjusting] = useState(startAdjusting);
  const [chosen, setSelected] = useState(0);
  // Another form may have fewer blocks.
  const selected = Math.min(chosen, blocks.length - 1);
  /** Corners being moved. Tied to the blocks they came from, so a new result replaces them. */
  const [draft, setDraft] = useState<{ blocks: readonly SheetBlock[]; corners: Quad[] } | null>(
    null,
  );

  // A URL for a Blob keeps it in memory until it is revoked. A ref function runs when the
  // element appears, and the function it returns when it goes.
  const showPhoto = useCallback(
    (image: HTMLImageElement) => {
      const url = URL.createObjectURL(photo);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [photo],
  );

  const moving = draft?.blocks === blocks ? draft.corners : null;
  const corners = moving ?? blocks.map((block) => block.corners);

  function moveCorner(corner: number, to: Point): Quad[] {
    const next = corners.map((quad, block) =>
      block === selected ? replaceCorner(quad, corner, to) : quad,
    );
    setDraft({ blocks, corners: next });
    return next;
  }

  function handlePointerMove(event: PointerEvent, corner: number) {
    const box = frame.current?.getBoundingClientRect();
    if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    moveCorner(corner, {
      x: clamp((event.clientX - box.left) / box.width),
      y: clamp((event.clientY - box.top) / box.height),
    });
  }

  function handleKeyDown(event: KeyboardEvent, corner: number, { x, y }: Point) {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.01 : 0.002;
    onAdjust(moveCorner(corner, { x: clamp(x + arrow.x * step), y: clamp(y + arrow.y * step) }));
  }

  return (
    <>
      <div className={styles.toolbar}>
        <Button aria-pressed={adjusting} onClick={() => setAdjusting(!adjusting)}>
          {adjusting ? 'Done adjusting' : 'Adjust grid'}
        </Button>
        {adjusting && (
          <label className={styles.form}>
            Form
            <select
              value={form.id}
              onChange={(event) => {
                const next = FORMS.find(({ id }) => id === event.target.value);
                if (next) onChooseForm(next.id);
              }}
            >
              {FORMS.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {adjusting && (
          <div className={styles.choices} role="group" aria-label="Block to adjust">
            {blocks.map((_, block) => (
              <Button
                key={block}
                aria-pressed={block === selected}
                onClick={() => setSelected(block)}
              >
                {moveRange(form, block)}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div ref={frame} className={styles.frame}>
        <img ref={showPhoto} alt="Scoresheet" />
        {/* The drawing uses fractions of the photo, stretched to whatever size it is shown. */}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {blocks.map((block, index) =>
            moving ? (
              <polygon key={index} points={toPoints(corners[index] ?? [])} />
            ) : (
              <g key={index} opacity={adjusting && index !== selected ? 0.35 : 1}>
                {block.nodes.map((line, row) => (
                  <polyline key={`row-${row}`} points={toPoints(line)} />
                ))}
                {block.nodes[0]?.map((_, column) => (
                  <polyline
                    key={`column-${column}`}
                    points={toPoints(block.nodes.flatMap((line) => line[column] ?? []))}
                  />
                ))}
              </g>
            ),
          )}
        </svg>
        {adjusting &&
          corners[selected]?.map((point, corner) => (
            <button
              key={corner}
              type="button"
              className={styles.handle}
              style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
              aria-label={`${CORNERS[corner]} corner. Move with the arrow keys.`}
              // Capture keeps the drag going when the pointer slips off the small handle.
              onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
              onPointerMove={(event) => handlePointerMove(event, corner)}
              onPointerUp={() => moving && onAdjust(moving)}
              onKeyDown={(event) => handleKeyDown(event, corner, point)}
            />
          ))}
      </div>
    </>
  );
}

/** Corners may lie a little outside the photo, where the sheet was cut off. */
function clamp(value: number): number {
  return Math.min(Math.max(value, -0.08), 1.08);
}

function replaceCorner([a, b, c, d]: Quad, corner: number, to: Point): Quad {
  return [
    corner === 0 ? to : a,
    corner === 1 ? to : b,
    corner === 2 ? to : c,
    corner === 3 ? to : d,
  ];
}

function toPoints(points: readonly Point[]): string {
  return points.map(({ x, y }) => `${x},${y}`).join(' ');
}
