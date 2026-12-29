import { useEffect, useRef } from 'react';
import type { MoveRow, NumberedMove } from '../../core/chess/game';
import styles from './MoveList.module.css';

interface MoveListProps {
  rows: readonly MoveRow[];
  currentPly: number;
  /** Moves to mark as uncertain, counted from 0. */
  doubts: readonly number[];
  onSelect: (ply: number) => void;
}

/** The moves, laid out like the paper scoresheet they will later be read from. */
export function MoveList({ rows, currentPly, doubts, onSelect }: MoveListProps) {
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

  const cell = (move: NumberedMove | null) => (
    <td>
      {move && (
        <button
          type="button"
          aria-current={move.ply === currentPly ? 'step' : undefined}
          onClick={() => onSelect(move.ply)}
        >
          {move.san}{' '}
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
