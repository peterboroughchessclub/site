import { useRef, useState } from 'react';
import { BlobImage } from '../../components/BlobImage';
import { Button } from '../../components/Button';
import { Toggle } from '../../components/Toggle';
import {
  FORMS,
  MOST_BLOCKS,
  MOST_ROWS,
  moveRange,
  movesOnly,
  rowsOfBlocks,
  type BlockForm,
  type Form,
  type FormChoice,
  type Quad,
} from '../../core/scoresheet/layout';
import type { SheetBlock } from '../../services/scoresheet/pipeline';
import { CornerHandles, toPoints } from './CornerHandles';
import styles from './GridOverlay.module.css';

interface GridOverlayProps {
  photo: Blob;
  form: Form;
  blocks: readonly SheetBlock[];
  startAdjusting: boolean;
  /** Whether to show the grid without being asked, because it may be off. */
  startShown: boolean;
  /** Called when the user starts to adjust. */
  onStart: () => void;
  /** Called with the blocks as the user wants them. */
  onAdjust: (form: FormChoice, corners: readonly Quad[]) => void;
  /** Looks for the grid again: for one known form, or for any. */
  onFind: (form: FormChoice) => void;
}

/** A block as people see it: its moves, without header or numbers. */
interface OwnBlock {
  readonly form: BlockForm;
  readonly corners: Quad;
}

const ANY = 'any';
const ROWS = Array.from({ length: MOST_ROWS - 4 }, (_, index) => index + 5);

/** The photo with the grid on top. Blocks can be moved, added and removed. They share one number of rows. */
export function GridOverlay({ photo, form, blocks, startAdjusting, startShown, onStart, onAdjust, onFind }: GridOverlayProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [adjusting, setAdjusting] = useState(startAdjusting);
  const [showGrid, setShowGrid] = useState(startShown);
  const [chosen, setSelected] = useState(0);
  // Another form may have fewer blocks.
  const selected = Math.min(chosen, blocks.length - 1);
  /** Tied to the blocks it came from, so a new result replaces it. */
  const [draft, setDraft] = useState<{ blocks: readonly SheetBlock[]; corners: Quad } | null>(null);
  const moving = draft?.blocks === blocks ? draft.corners : null;

  const own = blocks.map((block, index): OwnBlock => {
    const full = form.blocks[index] as BlockForm;
    return { form: movesOnly(full), corners: cornersOfMoves(full, block) };
  });
  const current = own[selected];
  const rows = Math.max(...own.map((block) => block.form.rows));

  /** Blocks are printed alike, so they have the same rows, except that a short one has fewer. */
  function withRows(next: readonly OwnBlock[], count: number) {
    const each = rowsOfBlocks(next.map((block) => block.corners), count);
    return next.map((block, index) => ({ ...block, form: { ...block.form, rows: each[index] ?? count } }));
  }

  function change(next: readonly OwnBlock[]) {
    onAdjust(
      next.map((block) => block.form),
      next.map((block) => block.corners),
    );
  }

  function addBlock() {
    const last = own.at(-1);
    if (!last) return;
    setSelected(own.length);
    change(withRows([...own, { form: last.form, corners: besideOf(last.corners) }], rows));
  }

  return (
    <>
      <div className={styles.toolbar}>
        <Toggle checked={showGrid || adjusting} disabled={adjusting} onChange={setShowGrid}>
          Show grid
        </Toggle>
        <Button
          aria-pressed={adjusting}
          onClick={() => {
            if (!adjusting) onStart();
            // It stays in sight, to see how it fits now.
            setShowGrid(true);
            setAdjusting(!adjusting);
          }}
        >
          {adjusting ? 'Done adjusting' : 'Adjust grid'}
        </Button>
        {adjusting && (
          <label className={styles.form}>
            Find
            <select value={form.id === 'other' ? ANY : form.id} onChange={({ target }) => onFind(choice(target.value))}>
              <option value={ANY}>Any grid</option>
              {FORMS.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {adjusting && current && (
        <div className={styles.adjust}>
          <p className={styles.hint}>
            Choose a block, then drag its corners around the moves only, from the first row to the last. Leave out
            the header and the printed numbers. A block that is clearly shorter gets fewer rows by itself.
          </p>
          <div className={styles.choices} role="group" aria-label="Block to adjust">
            {blocks.map((_, block) => (
              <Button key={block} aria-pressed={block === selected} onClick={() => setSelected(block)}>
                {moveRange(form, block)}
              </Button>
            ))}
            {blocks.length < MOST_BLOCKS && <Button onClick={addBlock}>Add a block</Button>}
          </div>
          <div className={styles.toolbar}>
            <label className={styles.form}>
              Rows in each block
              <select value={rows} onChange={({ target }) => change(withRows(own, Number(target.value)))}>
                {ROWS.map((rows) => (
                  <option key={rows}>{rows}</option>
                ))}
              </select>
            </label>
            {blocks.length > 1 && (
              <Button onClick={() => change(own.toSpliced(selected, 1))}>Remove this block</Button>
            )}
          </div>
        </div>
      )}

      <div ref={frame} className={styles.frame}>
        <BlobImage blob={photo} alt="Score sheet" />
        {/* The drawing uses fractions of the photo, stretched to whatever size it is shown. */}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {(showGrid || adjusting) && blocks.map((block, index) =>
            moving && index === selected ? (
              <polygon key={index} points={toPoints(moving)} />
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
        {adjusting && current && (
          <CornerHandles
            frame={frame}
            corners={moving ?? current.corners}
            onMove={(corners) => setDraft({ blocks, corners })}
            onDone={(corners) => {
              // A tap moves nothing, so there is nothing to read again.
              if (corners !== current.corners) change(withRows(own.with(selected, { ...current, corners }), rows));
            }}
          />
        )}
      </div>
    </>
  );
}

const choice = (value: string): FormChoice => FORMS.find(({ id }) => id === value)?.id ?? [];

function cornersOfMoves({ firstMove, white, black }: BlockForm, { nodes, corners }: SheetBlock): Quad {
  const [top, bottom] = [nodes[firstMove], nodes.at(-1)];
  const [a, b, c, d] = [top?.[white], top?.[black + 1], bottom?.[black + 1], bottom?.[white]];
  return a && b && c && d ? [a, b, c, d] : corners;
}

/** To the right of a block, as far as there is room. */
function besideOf(corners: Quad): Quad {
  const width = Math.max(...corners.map(({ x }) => x)) - Math.min(...corners.map(({ x }) => x));
  const room = 1.02 - Math.max(...corners.map(({ x }) => x));
  const by = Math.min(width * 1.12, room);
  const [a, b, c, d] = corners.map(({ x, y }) => ({ x: x + by, y }));
  return a && b && c && d ? [a, b, c, d] : corners;
}
