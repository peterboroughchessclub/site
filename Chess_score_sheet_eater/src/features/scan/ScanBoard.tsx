import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../../app/session-context';
import { Button } from '../../components/Button';
import { GrayCanvas } from '../../components/GrayCanvas';
import { Notice } from '../../components/Notice';
import { Toggle } from '../../components/Toggle';
import type { PlayedMove } from '../../core/chess/game';
import type { Notation } from '../../core/recognition/notation';
import type { CastlingSan } from '../../core/recognition/reading';
import { isSure } from '../../core/reconstruction/doubts';
import { isForgottenRow } from '../../core/reconstruction/forgotten-row';
import type { FoundGame } from '../../services/reconstruction/messages';
import type { Players } from '../../services/names/messages';
import type { GrayImage, MoveCell } from '../../services/scoresheet/pipeline';
import { canSend } from '../../services/shared-sheets';
import type { Decisions } from '../../services/storage';
import { BoardPage } from '../chessboard/BoardPage';
import { AiCheck } from './AiCheck';
import styles from './GameCheck.module.css';
import { MoveCheck } from './MoveCheck';
import { ReadingProgress } from './ReadingProgress';
import type { GameReading } from './useGameReading';

/** With fewer sure moves than this, the reading as a whole deserves a warning. */
const USABLE = 0.6;
/** Where this device remembers whether the handwriting is wanted. */
const HANDWRITING = 'show-handwriting';

// Storage may be blocked. The choice still applies until the page closes.
function wantsHandwriting(): boolean {
  try {
    return localStorage.getItem(HANDWRITING) !== 'off';
  } catch {
    return true;
  }
}
function rememberHandwriting(isWanted: boolean) {
  try {
    localStorage.setItem(HANDWRITING, isWanted ? 'on' : 'off');
  } catch {
    // See above.
  }
}

interface ScanBoardProps {
  /** Shown above the board. */
  steps: ReactNode;
  /** Said while the photos are not open. */
  waiting: ReactNode;
  /** The cells of one sheet, or of both players' sheets. Empty while the photos are being opened. */
  sheets: readonly (readonly MoveCell[])[];
  isDetected: boolean;
  /** Whether the cells can be read, or read again. */
  ready: boolean;
  reading: GameReading;
  /** Whether the two sheets seem to be of different games. */
  mismatch: boolean;
  decisions: Decisions;
  nameImages: Players<GrayImage> | null;
  isSent: boolean;
  /** The move being checked, counted from 0. */
  checking: number | null;
  onCheck: (ply: number | null) => void;
  onConfirm: (ply: number, goOn: boolean) => void;
  onCorrect: (ply: number, san: string, goOn: boolean) => void;
  onCastle: (ply: number, san: CastlingSan) => void;
  onEnd: (ply: number) => void;
  onMove: (move: PlayedMove) => void;
  /** Null if the last change cannot be undone. */
  onUndo: (() => void) | null;
}

/** The second step: the moves on the board, beside the handwriting they were read from. */
export function ScanBoard(props: ScanBoardProps) {
  const { sheets, reading, mismatch, decisions, onCheck } = props;
  const { game, ply, doubts } = useSession();
  const [handwriting, setHandwriting] = useState(wantsHandwriting);
  const { progress } = reading;
  const known = decisions.known.length;
  const found = decisions.delivered && !mismatch ? reading.found : null;
  const canCheck = props.ready && found !== null && progress === null;

  /** What was read at this place, as long as the board still has that move. */
  const readAt = (index: number) => {
    const move = found?.moves[index];
    return move && move.san === game.moves[index]?.san ? move : null;
  };
  /** The handwriting for a move, from each sheet that has it. */
  const cropsOf = (index: number) =>
    (readAt(index)?.cells ?? []).flatMap((cell, sheet) => {
      const image = cell === null ? undefined : sheets[sheet]?.[cell]?.image;
      return image ? [{ image, sheet }] : [];
    });
  /** A probability assumes that all earlier moves are right, so after a doubt it says little. */
  function noteOf(index: number): string | null {
    const move = readAt(index);
    if (!move) return null;
    if (index < known) return 'Checked';
    if (index > (doubts[0] ?? Infinity) && !doubts.includes(index)) return 'Provisional';
    // A high percentage beside a marked move would look like a contradiction.
    if (isSure(move) && !move.matchesInk) return 'Ink unclear';
    return `${Math.round(move.probability * 100)}%`;
  }

  // Stepping through the game puts the question aside, and coming back brings it up again.
  const open = canCheck && props.checking === ply ? props.checking : null;
  const openMove = open === null ? null : readAt(open);
  const proposed = open === null ? undefined : game.moves[open];

  return (
    <BoardPage
      scan={{
        top: props.steps,
        nameImages: handwriting ? props.nameImages : null,
        arrow: openMove && proposed ? proposed.from + proposed.to : undefined,
        currentPly: openMove && open !== null ? open + 1 : ply,
        cropsOf: handwriting && sheets.length > 0 ? (index) => (readAt(index) ? cropsOf(index).map(({ image }) => image) : null) : null,
        noteOf,
        onMove: props.onMove,
        // The position before the move, where the question about it can be answered.
        onSelect: canCheck ? (target) => (readAt(target - 1) ? onCheck(target - 1) : null) : null,
        onUndo: props.onUndo,
        listHeader: (
          <Toggle
            checked={handwriting}
            onChange={(isWanted) => {
              setHandwriting(isWanted);
              rememberHandwriting(isWanted);
            }}
          >
            Show handwriting
          </Toggle>
        ),
        panel: (
          <>
            {props.waiting}
            {openMove && open !== null ? (
              <MoveCheck
                key={open}
                game={game}
                ply={open}
                move={openMove}
                crops={cropsOf(open)}
                sheetCount={sheets.length}
                left={doubts.length}
                onConfirm={() => props.onConfirm(open, true)}
                onCorrect={(san) => props.onCorrect(open, san, true)}
                onCastle={(san) => props.onCastle(open, san)}
                onEnd={() => props.onEnd(open)}
                onClose={() => onCheck(null)}
              />
            ) : (
              !props.waiting && <Next {...props} found={found} canCheck={canCheck} />
            )}
            {found && !progress && <Warnings found={found} sheets={sheets} decisions={decisions} doubts={doubts.length} />}
          </>
        ),
        below: found && (
          <>
            {canCheck && found.moves.length > 0 && (
              <AiCheck
                sheets={sheets}
                found={found}
                game={game}
                doubtful={doubts}
                known={known}
                busy={progress !== null}
                onConfirm={(target) => props.onConfirm(target, false)}
                onCorrect={(target, san) => props.onCorrect(target, san, false)}
              />
            )}
            <Notations found={found} busy={!canCheck} onChange={reading.setNotation} />
            {decisions.ends.some((end) => end !== null) && (
              <Notice>
                You ended the game here.
                <Button disabled={!canCheck} onClick={reading.restoreEnd}>
                  Bring back the later cells
                </Button>
              </Notice>
            )}
            <LeftOut found={found} sheets={sheets} />
          </>
        ),
      }}
    />
  );
}

/** What to do now, with one button that stands out. */
function Next({ found, canCheck, reading, mismatch, isDetected, isSent, onCheck }: ScanBoardProps & { found: FoundGame | null; canCheck: boolean }) {
  const { game, doubts } = useSession();
  const navigate = useNavigate();
  const { progress, error } = reading;
  const [first] = doubts;
  if (progress) return <ReadingProgress progress={progress} />;
  if (error) {
    return (
      <Notice tone="error">
        {error}
        <Button variant="primary" onClick={reading.retry}>
          Try again
        </Button>
      </Notice>
    );
  }
  if (mismatch) {
    return (
      <Notice tone="error">
        These two sheets do not seem to be from the same game, so they were not put on the board. Check that you added
        the right photo.
        <Button onClick={() => void navigate('/scan')}>Go to the photos</Button>
      </Notice>
    );
  }
  if (!found || game.moves.length === 0) {
    return (
      <Notice>
        {isDetected ? 'No moves could be read from your photo.' : 'The app needs your help to find the moves in your photo.'}
        <Button variant="primary" onClick={() => void navigate('/scan')}>
          Go to the photo
        </Button>
      </Notice>
    );
  }
  const send = canSend ? 'send the sheet' : 'save the sheet';
  return (
    <section className={styles.next} aria-label="What to do now">
      {first === undefined ? (
        <>
          <p>
            <strong>Every move looks right.</strong> Click a move to compare it with the handwriting.
          </p>
          <div className={styles.actions}>
            <Button variant={isSent ? 'plain' : 'primary'} onClick={() => void navigate('/send')}>
              {isSent ? 'See what you shared' : `Next: ${send}`}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>
            <strong>
              {doubts.length} of {game.moves.length} moves to check.
            </strong>{' '}
            They are marked with a question mark. The rest may change as you go.
          </p>
          <div className={styles.actions}>
            <Button variant="primary" disabled={!canCheck} onClick={() => onCheck(first)}>
              Check next move
            </Button>
            <Button onClick={() => void navigate('/send')}>Skip to {canSend ? 'sending' : 'saving'}</Button>
          </div>
        </>
      )}
    </section>
  );
}

interface FoundProps {
  found: FoundGame;
  sheets: ScanBoardProps['sheets'];
}

function Warnings({ found: { moves }, sheets, decisions, doubts }: FoundProps & { decisions: Decisions; doubts: number }) {
  const known = decisions.known.length;
  const forgotten = moves.flatMap((_, ply) =>
    ply >= known && isForgottenRow(moves, ply) ? [`${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '...'}`] : [],
  );
  /** Castling that the user pointed out, but that fits no likely game. */
  const ignored = (decisions.castling ?? []).flatMap(({ sheet, cell, san }) => {
    const move = moves.find(({ cells }) => cells[sheet] === cell);
    const own = sheets[sheet]?.[cell];
    return own && move?.san.replace(/[+#]$/, '') !== san ? [`${san} at move ${own.number}`] : [];
  });
  return (
    <>
      {known === 0 && 1 - doubts / Math.max(1, moves.length) < USABLE && (
        <Notice>
          Much of this sheet could not be read, so many of these moves are guesses. Check them from the first one: each
          correction also improves the moves after it.
        </Notice>
      )}
      {forgotten.length > 0 && (
        <Notice>
          A row seems to be missing from the sheet, at move {forgotten.join(' and ')} The moves there are the best guess that
          makes the later ones possible, and the row may also have been a little earlier or later. Please check them.
        </Notice>
      )}
      {ignored.length > 0 && (
        <Notice>
          No likely game has {ignored.join(' and ')}. Several earlier moves may be misread, so check those first.
        </Notice>
      )}
    </>
  );
}

interface NotationsProps {
  found: FoundGame;
  busy: boolean;
  onChange: (sheet: number, notation: Notation) => void;
}

function Notations({ found: { notations }, busy, onChange }: NotationsProps) {
  return (
    <div className={styles.bar}>
      {notations.map((notation, sheet) => (
        <label key={sheet}>
          {notations.length > 1 ? `Notation ${sheet + 1}` : 'Notation'}
          <select value={notation} disabled={busy} onChange={({ target }) => onChange(sheet, target.value as Notation)}>
            <option value="algebraic">Algebraic (Nf3)</option>
            <option value="descriptive">Descriptive (N-KB3)</option>
          </select>
        </label>
      ))}
    </div>
  );
}

function LeftOut({ found: { unused }, sheets }: FoundProps) {
  if (unused.length === 0 || sheets.length === 0) return null;
  return (
    <section>
      <h3 className={styles.unusedTitle}>Cells left out</h3>
      <p className={styles.hint}>These seem to hold a repeated move, a note or the result.</p>
      <div className={styles.unused}>
        {unused.map(({ sheet, cell }) => {
          const left = sheets[sheet]?.[cell];
          return (
            left && (
              <figure key={`${sheet} ${cell}`}>
                <GrayCanvas image={left.image} label="" className={styles.crop} />
                <figcaption>
                  {left.number} {left.side}
                  {sheets.length > 1 && `, sheet ${sheet + 1}`}
                </figcaption>
              </figure>
            )
          );
        })}
      </div>
    </section>
  );
}
