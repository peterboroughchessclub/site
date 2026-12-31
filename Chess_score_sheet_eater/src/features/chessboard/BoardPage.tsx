import { useEffect, type ReactNode } from 'react';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Notice } from '../../components/Notice';
import { GrayCanvas } from '../../components/GrayCanvas';
import { fenAtPly, moveRows, positionStatus, type PlayedMove, type PositionStatus } from '../../core/chess/game';
import type { Score } from '../../core/engine/uci';
import type { GrayImage } from '../../core/scoresheet/image';
import type { Players } from '../../services/names/messages';
import { EnginePanel } from '../analysis/EnginePanel';
import { EvalBar } from '../analysis/EvalBar';
import { useEngineSettings } from '../analysis/engine-settings';
import { useEngine } from '../analysis/useEngine';
import { PlayerName } from '../players/PlayerName';
import styles from './BoardPage.module.css';
import { ChessBoard } from './ChessBoard';
import { MoveEntry } from './MoveEntry';
import { MoveList } from './MoveList';

/** What a game that was read from a photo adds to the board. */
interface ScanParts {
  /** Above the board. */
  top: ReactNode;
  /** Beside the board, above the moves: what to do now. */
  panel: ReactNode;
  /** Below the moves. */
  below: ReactNode;
  listHeader: ReactNode;
  nameImages: Players<GrayImage> | null;
  /** A move to point out, instead of the engine's. */
  arrow: string | undefined;
  /** The move to mark in the list, counted from 1. */
  currentPly: number;
  cropsOf: ((index: number) => readonly GrayImage[] | null) | null;
  noteOf: (index: number) => string | null;
  onMove: (move: PlayedMove) => void;
  /** Null while the moves are only there to look at. */
  onSelect: ((ply: number) => void) | null;
  onUndo: (() => void) | null;
}

export function BoardPage({ scan }: { scan?: ScanParts }) {
  const { game, ply, orientation, doubts, replaced, isCut } = useSession();
  const dispatch = useSessionDispatch();

  // Everything below is derived from the session on each render, not stored.
  const fen = fenAtPly(game, ply);
  const status = positionStatus(fen);
  const atEnd = ply === game.moves.length;

  const [settings, changeSettings] = useEngineSettings();
  const engine = useEngine(fen, settings);
  const bestLine = engine.analysis?.lines[0];
  const playMove = scan?.onMove ?? ((move: PlayedMove) => dispatch({ type: 'movePlayed', move }));
  const undo = scan ? scan.onUndo : () => dispatch({ type: 'replacementUndone' });
  const goTo = scan?.onSelect ?? ((target: number) => dispatch({ type: 'wentToPly', ply: target }));
  const player = (color: 'White' | 'Black') => (
    <div className={styles.player}>
      <PlayerName color={color} />
      {scan?.nameImages && (
        <GrayCanvas
          image={color === 'White' ? scan.nameImages.white : scan.nameImages.black}
          label={`${color}'s name on the sheet`}
        />
      )}
    </div>
  );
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
    <div className={`${styles.page} ${scan ? styles.scanned : ''}`}>
      <h1 className="visually-hidden">Board</h1>
      {scan && <div className={styles.top}>{scan.top}</div>}

      <section className={styles.boardColumn} aria-label="Chessboard">
        {player(players[0])}
        <div className={styles.boardRow}>
          {settings.enabled && (
            <EvalBar score={bestLine?.score ?? finalScore(status)} orientation={orientation} />
          )}
          <ChessBoard
            fen={fen}
            orientation={orientation}
            lastMove={game.moves[ply - 1]}
            suggestion={scan?.arrow ?? bestLine?.pv[0]}
            onMove={playMove}
          />
        </div>
        {player(players[1])}
      </section>

      <section className={styles.sheetColumn} aria-label="Moves">
        <p className={styles.status} role="status">
          {describe(status)}
          {atEnd && game.result !== '*' && <strong>{game.result.replace('1/2-1/2', '½–½')}</strong>}
        </p>

        {scan && <div className={styles.panel}>{scan.panel}</div>}

        {replaced && undo && (
          <Notice>
            {isCut
              ? scan
                ? 'You changed a move, so the later ones are read again.'
                : 'Your move replaced the rest of the game.'
              : 'You changed a move, so the later ones were read again. The moves before it count as checked.'}
            <Button
              onClick={undo}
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

        {scan?.listHeader}

        <MoveList
          rows={moveRows(game)}
          currentPly={scan?.currentPly ?? ply}
          doubts={doubts}
          onSelect={goTo}
          cropsOf={scan?.cropsOf ?? null}
          {...(scan ? { noteOf: scan.noteOf } : {})}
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

        <MoveEntry fen={fen} onMove={playMove} />
        {scan?.below}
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
