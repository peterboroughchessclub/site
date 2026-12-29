import { useState, type FormEvent } from 'react';
import { Button } from '../../components/Button';
import { applyMove, type PlayedMove } from '../../core/chess/game';
import styles from './MoveEntry.module.css';

interface MoveEntryProps {
  fen: string;
  onMove: (move: PlayedMove) => void;
}

/** Typed moves: quick for copying a scoresheet, and the keyboard route to the board. */
export function MoveEntry({ fen, onMove }: MoveEntryProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const typed = text.trim();
    if (!typed) return;
    const move = applyMove(fen, typed);
    if (!move) {
      setError(`${typed} is not a legal move here.`);
      return;
    }
    setText('');
    setError(null);
    onMove(move);
  }

  return (
    <form onSubmit={handleSubmit}>
      <label htmlFor="move-entry" className={styles.label}>
        Type a move
      </label>
      <div className={styles.row}>
        <input
          id="move-entry"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          placeholder="Nf3"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={error !== null}
          aria-describedby={error ? 'move-entry-error' : undefined}
        />
        <Button type="submit">Play</Button>
      </div>
      {error && (
        <p id="move-entry-error" role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </form>
  );
}
