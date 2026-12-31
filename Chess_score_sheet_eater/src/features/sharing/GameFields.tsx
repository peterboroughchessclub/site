import { useId } from 'react';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { dateOf, tagOf, type GameResult } from '../../core/chess/game';
import { LONGEST_EVENT, RESULTS } from '../../core/chess/game-details';
import styles from './GameFields.module.css';

/** The competition, date and result of the current game. They go in its PGN. */
export function GameFields() {
  const { game } = useSession();
  const dispatch = useSessionDispatch();
  const id = useId();
  return (
    <>
      <div className={styles.field}>
        <label htmlFor={`${id}-event`}>Competition</label>
        <input
          id={`${id}-event`}
          autoComplete="off"
          maxLength={LONGEST_EVENT}
          value={tagOf(game, 'Event')}
          // PGN writes an unknown value as "?".
          onChange={({ target }) => dispatch({ type: 'tagChanged', tag: 'Event', value: target.value || '?' })}
        />
      </div>
      <div className={styles.field}>
        <label htmlFor={`${id}-date`}>Date played</label>
        <input
          id={`${id}-date`}
          type="date"
          value={dateOf(game)}
          onChange={({ target }) =>
            dispatch({ type: 'tagChanged', tag: 'Date', value: target.value.replaceAll('-', '.') || '????.??.??' })
          }
        />
      </div>
      <div className={styles.field}>
        <label htmlFor={`${id}-result`}>Result</label>
        <select
          id={`${id}-result`}
          value={game.result}
          onChange={({ target }) => dispatch({ type: 'resultChanged', result: target.value as GameResult })}
        >
          {Object.entries(RESULTS).map(([result, name]) => (
            <option key={result} value={result}>
              {name}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}
