import { useEffect } from 'react';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Notice } from '../../components/Notice';
import { fenAtPly, moveRows, positionStatus, type PositionStatus } from '../../core/chess/game';
import type { Score } from '../../core/engine/uci';
import { EnginePanel } from '../analysis/EnginePanel';
import { EvalBar } from '../analysis/EvalBar';
import { useEngineSettings } from '../analysis/engine-settings';
import { useEngine } from '../analysis/useEngine';
import { PlayerName } from '../players/PlayerName';
import { useRestOfScan } from '../scan/useRestOfScan';
import styles from './BoardPage.module.css';
import { ChessBoard } from './ChessBoard';
import { MoveEntry } from './MoveEntry';
import { MoveList } from './MoveList';
import { ScanNotice } from './ScanNotice';

export function BoardPage() {
  const { id, game, ply, orientation, doubts, replaced, isCut } = useSession();
  const dispatch = useSessionDispatch();
  const rest = useRestOfScan();

  // Everything below is derived from the session on each render, not stored.
  const fen = fenAtPly(game, ply);
  const status = positionStatus(fen);
  const atEnd = ply === game.moves.length;

  const [settings, changeSettings] = useEngineSettings();
  const engine = useEngine(fen, settings);
  const bestLine = engine.analysis?.lines[0];
  const players = orientation === 'white' ? (['Black', 'White'] as const) : (['White', 'Black'] as const);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, dialog')) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'ArrowLeft') dispatch({ type: 'steppedBy', delta: -1 });
      else if (event.key === 'ArrowRight') dispatch({ type: 'steppedBy', delta: 1 });
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', handleKeyDown);
    // Runs when the page is left; without it, listeners would pile up.
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dispatch]);

  return (
    <div className={styles.page}>
      <h1 className="visually-hidden">Board</h1>

      <section className={styles.boardColumn} aria-label="Chessboard">
        <PlayerName color={players[0]} />
        <div className={styles.boardRow}>
          {settings.enabled && (
            <EvalBar score={bestLine?.score ?? finalScore(status)} orientation={orientation} />
          )}
          <ChessBoard
            fen={fen}
            orientation={orientation}
            lastMove={game.moves[ply - 1]}
            suggestion={bestLine?.pv[0]}
            onMove={(move) => dispatch({ type: 'movePlayed', move })}
          />
        </div>
        <PlayerName color={players[1]} />
      </section>

      <section className={styles.sheetColumn} aria-label="Moves">
        <p className={styles.status} role="status">
          {describe(status)}
          {atEnd && game.result !== '*' && <strong>{game.result.replace('1/2-1/2', '½–½')}</strong>}
        </p>

        {rest.state === 'none' && (
          <ScanNotice gameId={id} doubts={doubts.length} moves={game.moves.length} />
        )}
        {rest.state === 'reading' && <Notice>Reading the later moves from your photo again.</Notice>}
        {rest.state === 'failed' && (
          <Notice tone="error">
            The later moves could not be read from your photo again.
            <Button onClick={rest.retry}>Try again</Button>
          </Notice>
        )}

        {replaced && (
          <Notice>
            {isCut
              ? 'Your move replaced the rest of the game.'
              : 'You changed a move, so the later ones were read again. The moves before it count as checked.'}
            <Button
              onClick={() => {
                dispatch({ type: 'replacementUndone' });
                rest.undo();
              }}
            >
              Undo
            </Button>
          </Notice>
        )}

        <EnginePanel
          engine={engine}
          settings={settings}
          gameOver={status.kind !== 'playing'}
          onChange={changeSettings}
        />

        <MoveList
          rows={moveRows(game)}
          currentPly={ply}
          doubts={doubts}
          onSelect={(target) => dispatch({ type: 'wentToPly', ply: target })}
        />

        <div className={styles.controls}>
          <Button
            aria-label="First position"
            disabled={ply === 0}
            onClick={() => dispatch({ type: 'wentToPly', ply: 0 })}
          >
            <Icon name="first" />
          </Button>
          <Button
            aria-label="Previous move"
            disabled={ply === 0}
            onClick={() => dispatch({ type: 'steppedBy', delta: -1 })}
          >
            <Icon name="previous" />
          </Button>
          <Button
            aria-label="Next move"
            disabled={atEnd}
            onClick={() => dispatch({ type: 'steppedBy', delta: 1 })}
          >
            <Icon name="next" />
          </Button>
          <Button
            aria-label="Last position"
            disabled={atEnd}
            onClick={() => dispatch({ type: 'wentToPly', ply: game.moves.length })}
          >
            <Icon name="last" />
          </Button>
          <Button aria-label="Flip board" onClick={() => dispatch({ type: 'boardFlipped' })}>
            <Icon name="flip" />
          </Button>
        </div>

        <MoveEntry fen={fen} onMove={(move) => dispatch({ type: 'movePlayed', move })} />
      </section>
    </div>
  );
}

/** The engine has nothing to say about a finished game, but the bar still should. */
function finalScore(status: PositionStatus): Score | null {
  if (status.kind === 'checkmate') return { kind: 'mate', value: status.winner === 'w' ? 1 : -1 };
  return status.kind === 'draw' ? { kind: 'cp', value: 0 } : null;
}

function describe(status: PositionStatus): string {
  switch (status.kind) {
    case 'checkmate':
      return `Checkmate, ${status.winner === 'w' ? 'White' : 'Black'} wins`;
    case 'draw':
      return `Draw by ${status.reason}`;
    case 'playing':
      return `${status.turn === 'w' ? 'White' : 'Black'} to move${status.inCheck ? ', in check' : ''}`;
  }
}
