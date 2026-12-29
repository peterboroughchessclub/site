import { formatScore, whiteShare } from '../../core/engine/evaluation';
import type { Score } from '../../core/engine/uci';
import styles from './EvalBar.module.css';

interface EvalBarProps {
  /** Null while there is nothing to show yet. */
  score: Score | null;
  orientation: 'white' | 'black';
}

export function EvalBar({ score, orientation }: EvalBarProps) {
  const share = score ? whiteShare(score) : 0.5;
  return (
    <div
      className={`${styles.bar} ${orientation === 'black' ? styles.flipped : ''}`}
      role="img"
      aria-label={score ? `Evaluation ${formatScore(score)}` : 'No evaluation yet'}
    >
      <div className={styles.white} style={{ transform: `scaleY(${share})` }} />
    </div>
  );
}
