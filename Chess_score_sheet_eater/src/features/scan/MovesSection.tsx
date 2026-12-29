import type { ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import type { FoundGame } from '../../services/reconstruction/messages';
import type { MoveCell } from '../../services/scoresheet/pipeline';
import type { Decisions } from '../../services/storage';
import { CellTable } from './CellTable';
import { GameReview } from './GameReview';
import styles from './GameReview.module.css';
import type { Progress } from './read-game';
import { useGameReading } from './useGameReading';

interface MovesSectionProps {
  /** The cells of one sheet, or of both players' sheets. */
  sheets: readonly (readonly MoveCell[])[];
  /** Which sheet's cells to show before the moves are read. */
  shown: number;
  /** False while the grid is not in place, so that the cells mean nothing yet. */
  ready: boolean;
  /** Whether to open the first move in doubt without being asked. */
  startChecking: boolean;
  decisions: Decisions;
  onDecide: (decisions: Decisions) => void;
  /** Called for each new game, and when the user confirms some of its moves. */
  onFound: (found: FoundGame, decisions: Decisions) => void;
  /** What to show below the moves. There is no game while it is being searched, or if none was found. */
  below: (found: FoundGame | null) => ReactNode;
}

/**
 * From this conflict two sheets are taken for different games. In measurements, sheets of
 * one game stayed below 0.3, and sheets of different games were above 7.
 */
const DIFFERENT_GAMES = 2;

/** Shows the cells, and reads the game they hold without being asked. */
export function MovesSection(props: MovesSectionProps) {
  const { sheets, shown, decisions, onDecide } = props;
  const isWritten = sheets.flat().some((cell) => cell.written);
  const reading = useGameReading(sheets, {
    ready: props.ready && isWritten,
    decisions,
    onDecide,
    onFound: (found, used) => {
      if (found.moves.length > 0 && found.conflict <= DIFFERENT_GAMES) props.onFound(found, used);
    },
  });
  const { found, progress, error } = reading;

  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {progress && <ProgressLine progress={progress} />}
      {found ? (
        <GameReview
          sheets={sheets}
          found={found}
          known={decisions.known.length}
          startChecking={props.startChecking}
          ended={decisions.ends.some((end) => end !== null)}
          busy={progress !== null}
          ignored={(decisions.castling ?? []).flatMap(({ sheet, cell, san }) => {
            const move = found.moves.find(({ cells }) => cells[sheet] === cell);
            const own = sheets[sheet]?.[cell];
            return own && move?.san.replace(/[+#]$/, '') !== san ? [`${san} at move ${own.number}`] : [];
          })}
          mismatch={found.conflict > DIFFERENT_GAMES}
          onConfirm={reading.confirm}
          onCorrect={reading.correct}
          onCastle={reading.castle}
          onEnd={reading.endBefore}
          onRestoreEnd={reading.restoreEnd}
          onNotation={reading.setNotation}
        />
      ) : (
        <>
          {error && !progress && (
            <div className={styles.start}>
              <Button variant="primary" onClick={reading.retry}>
                Try again
              </Button>
            </div>
          )}
          <CellTable cells={sheets[shown] ?? []} />
        </>
      )}
      {!progress && props.below(found && found.conflict <= DIFFERENT_GAMES && found.moves.length > 0 ? found : null)}
    </>
  );
}

const STEPS: Record<Progress['step'], string> = {
  reading: 'Reading the handwriting',
  searching: 'Looking for the game that fits',
  checking: 'Checking odd moves with Stockfish',
};

function ProgressLine({ progress: { step, done, total } }: { progress: Progress }) {
  return (
    <label className={styles.progress}>
      {STEPS[step]}
      <progress value={done} max={total} />
    </label>
  );
}
