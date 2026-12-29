import { useId } from 'react';
import { Chessboard } from 'react-chessboard';
import styles from './GameCard.module.css';

interface GameCardProps {
  title: string;
  detail: string;
  fen: string;
  onOpen: () => void;
  onDelete?: () => void;
}

const LIGHT = { backgroundColor: 'var(--square-light)' };
const DARK = { backgroundColor: 'var(--square-dark)' };

export function GameCard({ title, detail, fen, onOpen, onDelete }: GameCardProps) {
  // react-chessboard needs a distinct id for each board on a page.
  const id = useId();
  return (
    <article className={styles.card}>
      {/* A picture of the position. `inert` keeps it out of the tab order. */}
      <div className={styles.thumbnail} inert>
        <Chessboard
          options={{
            id,
            position: fen,
            allowDragging: false,
            allowDrawingArrows: false,
            showNotation: false,
            showAnimations: false,
            lightSquareStyle: LIGHT,
            darkSquareStyle: DARK,
          }}
        />
      </div>
      <div className={styles.text}>
        {/* The CSS stretches this button's hit area over the whole card. */}
        <button type="button" className={styles.open} onClick={onOpen}>
          {title}
        </button>
        <p>{detail}</p>
        {onDelete && (
          <button
            type="button"
            className={styles.delete}
            aria-label={`Delete ${title}`}
            onClick={onDelete}
          >
            Delete
          </button>
        )}
      </div>
    </article>
  );
}
