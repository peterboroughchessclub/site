import { useState } from 'react';
import { GrayCanvas } from '../../components/GrayCanvas';
import type { MoveCell } from '../../services/scoresheet/pipeline';
import styles from './CellTable.module.css';

export function CellTable({ cells }: { cells: readonly MoveCell[] }) {
  const [showAll, setShowAll] = useState(false);

  const lastWritten = Math.max(0, ...cells.filter((cell) => cell.written).map((c) => c.number));
  const total = Math.max(0, ...cells.map((cell) => cell.number));
  const rows = Array.from({ length: showAll ? total : lastWritten }, (_, index) => index + 1);

  const cell = (number: number, side: MoveCell['side']) => {
    const found = cells.find((candidate) => candidate.number === number && candidate.side === side);
    return (
      <td className={found?.written ? undefined : styles.blank}>
        {found && (
          <GrayCanvas
            image={found.image}
            label={`${number} ${side}${found.written ? '' : ', blank'}`}
            className={styles.crop}
          />
        )}
      </td>
    );
  };

  return (
    <>
      <div className={styles.summary}>
        <span>{lastWritten > 0 ? `Writing found up to move ${lastWritten}` : 'No writing found'}</span>
        <label>
          <input
            type="checkbox"
            checked={showAll}
            onChange={(event) => setShowAll(event.target.checked)}
          />
          Show blank rows
        </label>
      </div>
      <div className={styles.scroller}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">No.</th>
              <th scope="col">White</th>
              <th scope="col">Black</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((number) => (
              <tr key={number}>
                <th scope="row">{number}</th>
                {cell(number, 'white')}
                {cell(number, 'black')}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
