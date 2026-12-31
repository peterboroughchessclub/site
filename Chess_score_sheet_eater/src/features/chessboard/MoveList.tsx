import { useEffect, useRef } from 'react';
import { GrayCanvas } from '../../components/GrayCanvas';
import type { MoveRow, NumberedMove } from '../../core/chess/game';
import type { GrayImage } from '../../core/scoresheet/image';
import styles from './MoveList.module.css';

interface MoveListProps {
  rows: readonly MoveRow[];
  currentPly: number;
  /** Moves to mark as uncertain, counted from 0. */
  doubts: readonly number[];
  onSelect: (ply: number) => void;
  /** The handwriting of a move, counted from 0, or null to leave it out. An empty list means that it is not on the sheet. */
  cropsOf?: ((index: number) => readonly GrayImage[] | null) | null;
  /** How sure a move is, if that is known. */
  noteOf?: (index: number) => string | null;
}

/** The moves, laid out like the paper scoresheet they will later be read from. */
export function MoveList({ rows, currentPly, doubts, onSelect, cropsOf, noteOf }: MoveListProps) {
  const scroller = useRef<HTMLDivElement>(null);

  // Keep the current move visible. Only the list is scrolled: scrollIntoView would
  // also scroll the page, which pushes the board off a phone screen.
  useEffect(() => {
    const list = scroller.current;
    const current = list?.querySelector('[aria-current]');
    if (!list || !current) return;
    const listBox = list.getBoundingClientRect();
    const box = current.getBoundingClientRect();
    const headerHeight = 40;
    if (box.top < listBox.top + headerHeight) {
      list.scrollTop -= listBox.top + headerHeight - box.top;
    } else if (box.bottom > listBox.bottom) {
      list.scrollTop += box.bottom - listBox.bottom;
    }
  }, [currentPly, rows]);

  const cropsFor = (move: NumberedMove) => {
    const crops = cropsOf?.(move.ply - 1);
    if (!crops) return null;
    if (crops.length === 0) return <span className={styles.absent}>Not on the sheet</span>;
    return crops.map((image, index) => <GrayCanvas key={index} image={image} label="" className={styles.crop} />);
  };
  const cell = (move: NumberedMove | null) => (
    <td>
      {move && (
        <button
          type="button"
          aria-current={move.ply === currentPly ? 'step' : undefined}
          onClick={() => onSelect(move.ply)}
        >
          {cropsFor(move)}
          {move.san} {noteOf && <span className={styles.note}>{noteOf(move.ply - 1)}</span>}
          {doubts.includes(move.ply - 1) && (
            <span className={styles.doubt} title="Not sure of this move">
              ?<span className="visually-hidden"> not sure</span>
            </span>
          )}
        </button>
      )}
    </td>
  );

  return (
    <div ref={scroller} className={styles.scroller}>
      <table className={styles.sheet}>
        <thead>
          <tr>
            <th scope="col">No.</th>
            <th scope="col">White</th>
            <th scope="col">Black</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.number}>
              <th scope="row">{row.number}</th>
              {cell(row.white)}
              {cell(row.black)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className={styles.empty}>Move a piece or type a move to start the game.</p>
      )}
    </div>
  );
}
