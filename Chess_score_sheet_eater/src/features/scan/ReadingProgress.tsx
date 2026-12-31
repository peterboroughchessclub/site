import styles from './GameCheck.module.css';
import type { Progress } from './read-game';

const STEPS: Record<Progress['step'], string> = {
  reading: 'Reading the handwriting',
  searching: 'Looking for the game that fits',
  checking: 'Checking odd moves with Stockfish',
};

export function ReadingProgress({ progress: { step, done, total } }: { progress: Progress }) {
  return (
    <label className={styles.progress}>
      {STEPS[step]}
      <progress value={done} max={total} />
    </label>
  );
}
