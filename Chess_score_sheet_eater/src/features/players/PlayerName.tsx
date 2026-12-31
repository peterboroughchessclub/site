import { useId } from 'react';
import { useLibrary } from '../../app/library-context';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { tagOf } from '../../core/chess/game';
import { knownNames } from './known-names';
import styles from './PlayerName.module.css';

/** The name of one player of the current game, to read and to change. */
export function PlayerName({ color }: { color: 'White' | 'Black' }) {
  const { game, guesses } = useSession();
  const { games } = useLibrary();
  const dispatch = useSessionDispatch();
  const listId = useId();
  const name = game.tags[color];
  return (
    <div className={styles.player}>
      <span className={color === 'White' ? styles.whiteChip : styles.blackChip} aria-hidden="true" />
      <input
        className={styles.name}
        aria-label={`${color}'s name`}
        placeholder={`${color}: type a name`}
        autoComplete="off"
        spellCheck={false}
        list={listId}
        value={tagOf(game, color)}
        // PGN writes an unknown value as "?".
        onChange={({ target }) => dispatch({ type: 'tagChanged', tag: color, value: target.value || '?' })}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      {/* The browser offers these while typing. */}
      <datalist id={listId}>
        {knownNames(games).map((known) => (
          <option key={known} value={known} />
        ))}
      </datalist>
      {guesses.includes(color) && (
        <button
          type="button"
          className={styles.guess}
          aria-label={`${name ?? color} is right`}
          title="Read from the photo. Change it if it is wrong."
          onClick={() => dispatch({ type: 'nameConfirmed', color })}
        >
          Is this right?
        </button>
      )}
    </div>
  );
}
