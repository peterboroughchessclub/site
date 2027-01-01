import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/Button';
import { GrayCanvas } from '../../components/GrayCanvas';
import { Notice } from '../../components/Notice';
import { formOf, moveRange, type Form, type FormChoice, type Quad } from '../../core/scoresheet/layout';
import type { SheetReading, SheetSteps } from '../../services/scoresheet/pipeline';
import { CellTable } from './CellTable';
import { GridOverlay } from './GridOverlay';
import { PhotoButtons } from './PhotoButtons';
import { ReadingProgress } from './ReadingProgress';
import styles from './ScanWorkspace.module.css';
import type { GameReading } from './useGameReading';
import type { Sheet } from './useSheets';

/** Below this share of visible crossings, the grid deserves a second look. */
const GOOD_FIT = 0.7;
/** One for each player. */
const MOST_SHEETS = 2;

interface PhotoViewProps {
  sheets: readonly Sheet[];
  shown: number;
  busy: boolean;
  reading: GameReading;
  /** How many moves need a check, and how many there are on the board. */
  doubts: number;
  moves: number;
  onShow: (index: number) => void;
  /** Called when the user starts to work on the grid. */
  onStart: () => void;
  /** @param isOtherForm whether the cells have other places now */
  onAdjust: (sheet: Sheet, form: FormChoice, corners: readonly Quad[], isOtherForm: boolean) => void;
  onFind: (sheet: Sheet, form: FormChoice) => void;
  onSecond: (photo: File) => void;
  onRemove: (sheet: Sheet) => void;
}

/** The first step: the photo, and where its moves are. */
export function PhotoView(props: PhotoViewProps) {
  const { sheets, shown, busy, reading, onShow } = props;
  const sheet = sheets[shown];
  if (!sheet) return null;
  return (
    <>
      <FitNotice reading={sheet.reading} />
      <Next {...props} />
      <div className={styles.columns} aria-busy={busy}>
        <section>
          <h2>{sheets.length > 1 ? 'Photos' : 'Photo'}</h2>
          <SheetBar count={sheets.length} shown={shown} onShow={onShow}>
            <Button disabled={busy} onClick={() => props.onRemove(sheet)}>
              Remove this sheet
            </Button>
          </SheetBar>
          <GridOverlay
            // Only a new photo starts afresh; a moved corner keeps the handles in place.
            key={shown}
            photo={sheet.photo}
            form={sheet.reading.form}
            blocks={sheet.reading.blocks}
            startAdjusting={!sheet.reading.detected}
            startShown={poorBlocks(sheet.reading).length > 0}
            onStart={props.onStart}
            onAdjust={(form, corners) =>
              props.onAdjust(sheet, form, corners, hasOtherCells(sheet.reading.form, formOf(form)))
            }
            onFind={(form) => props.onFind(sheet, form)}
          />
        </section>
        <section className={styles.aside}>
          {sheets.length < MOST_SHEETS && (
            <div className={styles.card}>
              <h3>Got the other player's sheet too?</h3>
              <p className={styles.hint}>
                {busy ? 'Finding the moves.' : 'What is hard to read on one is often clear on the other.'}
              </p>
              <PhotoButtons label="Photo of the other player's sheet" disabled={busy} onPhoto={props.onSecond} />
            </div>
          )}
          {!busy && !reading.found && <CellTable cells={sheet.reading.cells} />}
        </section>
      </div>
      <Pictures key={sheet.id} steps={sheet.steps} />
    </>
  );
}

/** Says how far the reading is, and leads on. */
function Next({ sheets, busy, reading, doubts, moves }: PhotoViewProps) {
  const navigate = useNavigate();
  const { progress, error, found } = reading;
  if (busy) return <Notice>Finding the moves again.</Notice>;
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
  const isReady = found !== null && progress === null;
  if (!isReady && !progress) {
    return sheets.every((own) => own.reading.detected) ? <Notice>No writing was found in the grid.</Notice> : (
      <div className={styles.card}>
        <p>Too much work to put the grid in place? You can send us the sheet as it is, so that the app learns from it.</p>
        <div>
          <Button onClick={() => void navigate('/send')}>Send it as it is</Button>
        </div>
      </div>
    );
  }
  return (
    <div className={`${styles.card} ${styles.next}`}>
      {progress ? (
        <ReadingProgress progress={progress} />
      ) : (
        <p>
          {moves === 0
            ? 'No moves could be made out.'
            : doubts > 0
              ? `${moves} moves read. ${doubts} ${doubts === 1 ? 'needs' : 'need'} a check.`
              : `${moves} moves read, and they all look right.`}
        </p>
      )}
      <div>
        <Button variant="primary" disabled={!isReady} onClick={() => void navigate('/board')}>
          Next: check the moves
        </Button>
      </div>
    </div>
  );
}

interface SheetBarProps {
  count: number;
  shown: number;
  onShow: (index: number) => void;
  children?: ReactNode;
}

/** Chooses between the two players' sheets, if there are two. */
export function SheetBar({ count, shown, onShow, children }: SheetBarProps) {
  if (count < 2) return null;
  return (
    <div className={styles.sheetBar}>
      {Array.from({ length: count }, (_, index) => (
        <Button key={index} aria-pressed={index === shown} onClick={() => onShow(index)}>
          Sheet {index + 1}
        </Button>
      ))}
      {children}
    </div>
  );
}

/** The user's decisions name cells by their place, which means another cell once a block has more rows. */
function hasOtherCells(before: Form, after: Form): boolean {
  const rows = ({ blocks }: Form) => blocks.map((block) => block.rows).join();
  return rows(before) !== rows(after);
}

/** The blocks whose grid was hard to see, by their moves. */
const poorBlocks = (reading: SheetReading) =>
  reading.blocks.flatMap(({ found }, block) => (found < GOOD_FIT ? [moveRange(reading.form, block)] : []));

function FitNotice({ reading }: { reading: SheetReading }) {
  if (!reading.detected) {
    return (
      <Notice tone="error">
        No score sheet grid was found. Set the number of blocks and rows below, then drag the corners of each
        block around its moves. If that is too much work, you can still send us the sheet as it is.
      </Notice>
    );
  }
  const poor = poorBlocks(reading);
  if (poor.length === 0) return null;
  return (
    <Notice>Check moves {poor.join(' and ')}. The grid there was hard to see, so press Adjust grid if it is off.</Notice>
  );
}

/** The pictures are large, so they are drawn only once someone wants to see them. */
function Pictures({ steps }: { steps: SheetSteps }) {
  const [open, setOpen] = useState(false);
  const pictures = [
    { image: steps.evened, label: 'Even out the lighting' },
    { image: steps.ink, label: 'Keep whatever is darker than its surroundings' },
    { image: steps.lines, label: 'Keep long straight lines, then look for matching blocks side by side' },
  ];
  return (
    <details className={styles.steps} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>How the grid was found</summary>
      {open && (
        <div className={styles.stepList}>
          {pictures.map(({ image, label }, index) => (
            <figure key={label}>
              <GrayCanvas image={image} label={label} />
              <figcaption>
                {index + 1}. {label}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </details>
  );
}
