import { useEffect, useId, useRef, useState } from 'react';
import { messageOf } from '../../core/message-of';
import { BlobImage } from '../../components/BlobImage';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { listDetails, type GameDetails } from '../../core/chess/game-details';
import { choiceOf, type Quad } from '../../core/scoresheet/layout';
import {
  areaInside,
  describeSheet,
  LONGEST_FEEDBACK,
  packSheet,
  sharedArea,
  type PlayerNames,
  type ReadingHistory,
} from '../../core/scoresheet/shared-sheet';
import { pictureOfMoves } from '../../services/pictures';
import type { FoundGame } from '../../services/reconstruction/messages';
import {
  canSend,
  deleteSheet,
  ownWriterId,
  randomId,
  replaceSheet,
  sentSheets,
  type SentSheet,
} from '../../services/shared-sheets';
import { CornerHandles, toPoints } from '../scan/CornerHandles';
import type { Sheet } from '../scan/useSheets';
import { downloadBlob } from '../sharing/download';
import gridStyles from '../scan/GridOverlay.module.css';
import styles from './VerifiedSheet.module.css';

interface VerifiedSheetProps {
  gameId: string;
  /** Which of the two players' sheets this is. */
  index: number;
  sheet: Sheet;
  /** What the app made of it, or null if that is no game. */
  found: FoundGame | null;
  history: ReadingHistory | null;
  /** As typed or corrected. Empty if unknown. */
  names: PlayerNames;
  details: GameDetails;
  /** How many moves still need a look. */
  doubts: number;
  onSentChange: () => void;
}

/** Offers to share a sheet as an example, for testing or training the reader. Also one that went wrong. */
export function VerifiedSheet(props: VerifiedSheetProps) {
  const { found, names, details, onSentChange } = props;
  const readSent = () => sentSheets().filter(({ gameId, sheet }) => gameId === props.gameId && sheet === props.index);
  /** More than one only if an older copy could not be deleted. */
  const [sent, setSent] = useState(readSent);
  const isSent = sent.length > 0;
  /** Open from the start, unless that would send it twice. */
  const [open, setOpen] = useState(!isSent);
  function update() {
    setSent(readSent());
    onSentChange();
  }

  return (
    <section className={styles.section}>
      <h2>Help it read better</h2>
      <p className={styles.hint}>
        A checked sheet shows the app how people really write, and one that went wrong shows what it has to learn.{' '}
        Only the moves are needed. Names are left out unless you add them.
      </p>
      {isSent && !open && (
        <Sent
          sent={sent}
          hasChanged={sent.some(
            (own) =>
              (own.moves !== undefined && own.moves !== movesOf(found)) ||
              (own.names !== undefined && listOf(own.names) !== listOf(names)) ||
              (own.details !== undefined && listDetails(own.details) !== listDetails(details)),
          )}
          withNames={sent.some((own) => own.names !== undefined)}
          onUpdate={() => setOpen(true)}
          onDeleted={() => {
            update();
            setOpen(true);
          }}
        />
      )}
      {open && (
        <VerifyForm
          {...props}
          before={sent}
          onSent={() => {
            update();
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}

/** "Anna (White) and Ben (Black)" */
const listOf = ({ white, black }: PlayerNames) =>
  [white && `${white} (White)`, black && `${black} (Black)`].filter(Boolean).join(' and ');

const movesOf = (found: FoundGame | null) => (found?.moves ?? []).map(({ san }) => san).join(' ');

interface SentProps {
  sent: readonly SentSheet[];
  /** Whether the moves, names or details here are no longer those that were sent. */
  hasChanged: boolean;
  withNames: boolean;
  onUpdate: () => void;
  onDeleted: () => void;
}

function Sent({ sent, hasChanged, withNames, onUpdate, onDeleted }: SentProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    setBusy(true);
    setError(null);
    try {
      for (const own of sent) await deleteSheet(own);
      onDeleted();
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }
  return (
    <>
      <Notice>
        {hasChanged
          ? 'The moves, names or details have changed since you shared this sheet. '
          : 'You shared this sheet. Thank you! '}
        {withNames ? 'The shared copy has names in it.' : 'The shared copy has no names. You can add them by updating it.'}{' '}
        <Button variant={hasChanged ? 'primary' : 'plain'} disabled={busy} onClick={onUpdate}>
          Update the shared copy
        </Button>
        <Button disabled={busy} onClick={() => void remove()}>
          Delete the shared copy
        </Button>
      </Notice>
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
}

interface VerifyFormProps extends VerifiedSheetProps {
  /** The copies that this one replaces. */
  before: readonly SentSheet[];
  onSent: () => void;
  onClose: () => void;
}

function VerifyForm({ before, gameId, index, sheet, found, history, names, details, doubts, onSent, onClose }: VerifyFormProps) {
  const feedbackId = useId();
  const [feedback, setFeedback] = useState(before.at(-1)?.feedback ?? '');
  const [result, setResult] = useState<'right' | 'wrong' | null>(found ? null : 'wrong');
  /** Around the moves, for a sheet whose grid may be wrong as well. */
  const [part, setPart] = useState(() => partOf(sheet));
  const [picture, setPicture] = useState<Blob | null>(null);
  const [isPublishable, setPublishable] = useState(false);
  const [writer, setWriter] = useState<'me' | 'other' | null>(null);
  /** The details that may be published, or null without permission. It is not permission for others typed later. */
  const [permittedFor, setPermittedFor] = useState<string | null>(null);
  const known = listDetails(details);
  const permitted = permittedFor === known;
  /** The names that may be shared. Permission for these is not permission for others typed later. */
  const [allowed, setAllowed] = useState('');
  const list = listOf(names);
  const shared = list !== '' && allowed === list ? names : null;
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The same for every try, so that a second one does not make a second sheet. */
  const [ids] = useState(() => ({ id: randomId(), key: randomId() }));
  const { photo, reading } = sheet;

  useEffect(() => {
    if (result !== 'right') return;
    let left = false;
    pictureOfMoves(photo, sharedArea(reading.form, reading.blocks)).then(
      (blob) => {
        if (!left) setPicture(blob);
      },
      (failure: unknown) => {
        console.error('The picture could not be made:', failure);
        if (!left) setError('The picture could not be made.');
      },
    );
    return () => {
      left = true;
    };
  }, [photo, reading, result]);

  const ready = (result === 'right' ? picture !== null : result === 'wrong') && isPublishable && writer !== null && permitted && !busy;

  /** Permission for one person's handwriting is not permission for another's. */
  function chooseWriter(next: 'me' | 'other') {
    if (next !== writer) setPermittedFor(null);
    setWriter(next);
  }

  /** What is written about a picture has to be about that picture, so the names are asked about again. */
  function chooseResult(next: 'right' | 'wrong') {
    if (next !== result) setPublishable(false);
    setResult(next);
  }

  async function makeFile(): Promise<Blob> {
    const isRight = result === 'right';
    const area = isRight ? sharedArea(reading.form, reading.blocks) : areaInside(part);
    const blob = isRight && picture ? picture : await pictureOfMoves(photo, area);
    const description = describeSheet({
      result: isRight ? 'right' : 'wrong',
      id: ids.id,
      savedOn: new Date().toISOString().slice(0, 10),
      form: reading.detected ? choiceOf(reading.form) : null,
      box: area.box,
      corners: reading.detected ? reading.blocks.map(({ corners }) => corners) : [],
      notation: found?.notations[index] ?? 'algebraic',
      moves: found?.moves ?? [],
      sheet: index,
      cells: reading.cells,
      writer: writer === 'me' ? ownWriterId() : null,
      names: shared,
      game: details,
      feedback,
      history: found && history,
    });
    return packSheet(description, blob);
  }

  async function save() {
    setError(null);
    try {
      downloadBlob(`${ids.id.slice(0, 8)}.scoresheet`, await makeFile());
      setSaved(true);
    } catch (failure) {
      setError(messageOf(failure));
    }
  }

  async function send() {
    setBusy(true);
    setError(null);
    const sent = { ...ids, gameId, sheet: index, moves: movesOf(found), details, feedback, ...(shared ? { names: shared } : {}) };
    try {
      await replaceSheet(before, sent, await makeFile());
      onSent();
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <div className={styles.form}>
      <fieldset className={styles.choices}>
        <legend>Did the app read it well?</legend>
        <label className={styles.choice}>
          <input
            type="radio"
            name="result"
            checked={result === 'right'}
            disabled={!found}
            onChange={() => chooseResult('right')}
          />
          <span>
            I compared every move with the sheet, and they are all right.
            {doubts > 0 && ` The app is not sure of ${doubts}, so look at ${doubts === 1 ? 'that one' : 'those'} well.`}
          </span>
        </label>
        <label className={styles.choice}>
          <input
            type="radio"
            name="result"
            checked={result === 'wrong'}
            onChange={() => chooseResult('wrong')}
          />
          The app got it wrong, or I gave up checking.
        </label>
      </fieldset>
      <div className={styles.feedback}>
        <label htmlFor={feedbackId}>{result === 'wrong' ? 'What went wrong?' : 'Anything to tell us?'} (optional)</label>
        <textarea
          id={feedbackId}
          rows={3}
          maxLength={LONGEST_FEEDBACK}
          aria-describedby={`${feedbackId}-hint`}
          value={feedback}
          onChange={({ target }) => setFeedback(target.value)}
        />
        <p id={`${feedbackId}-hint`} className={styles.hint}>
          Such as “The grid missed two rows” or “Move 14 says Nf3, not Nd2”. We use it to improve the app, and do not publish it.
        </p>
      </div>
      {result === 'wrong' && <PartPicker photo={photo} part={part} onChange={setPart} />}
      {result === 'right' && picture && (
        <figure className={styles.picture}>
          <BlobImage blob={picture} alt="The part of your sheet that will be saved" />
          <figcaption>Only this part of the photo is used.</figcaption>
        </figure>
      )}
      <label className={styles.choice}>
        <input type="checkbox" checked={isPublishable} onChange={(event) => setPublishable(event.target.checked)} />
        The picture shows nothing private. If there are names in it, everyone named has given permission to publish them, and
        is 18 or older.
      </label>
      <fieldset className={styles.choices}>
        <legend>Who wrote this sheet?</legend>
        <label className={styles.choice}>
          <input
            type="radio"
            name="writer"
            checked={writer === 'me'}
            onChange={() => chooseWriter('me')}
          />
          I did
        </label>
        <label className={styles.choice}>
          <input
            type="radio"
            name="writer"
            checked={writer === 'other'}
            onChange={() => chooseWriter('other')}
          />
          Someone else
        </label>
      </fieldset>
      <label className={styles.permission}>
        <input
          type="checkbox"
          checked={permitted}
          disabled={writer === null}
          onChange={(event) => setPermittedFor(event.target.checked ? known : null)}
        />
        <span>
          <strong>
            {writer === 'other'
              ? 'The person who wrote this sheet gives permission'
              : 'I give permission'}
          </strong>{' '}
          to test and train the reader with this picture and its moves, and to publish them
          {known && `, with the details of the game (${known}),`} for anyone to see.{' '}
          {writer === 'other' ? 'That person is' : 'I am'} 18 or older.
        </span>
      </label>
      {list === '' ? (
        <p className={styles.hint}>To share the players' names as well, type them under Players above.</p>
      ) : (
        <label className={styles.permission}>
          <input
            type="checkbox"
            checked={shared !== null}
            onChange={(event) => setAllowed(event.target.checked ? list : '')}
          />
          <span>
            <strong>Also save the names</strong> {list}. Everyone named here has given permission to save their name with
            this game and to publish it for anyone to see, and is 18 or older. Leave this empty to send no names.
          </span>
        </label>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {saved && <Notice>Saved to your downloads. Nothing was sent.</Notice>}
      <div className={styles.actions}>
        {canSend && (
          <Button variant="primary" disabled={!ready} onClick={() => void send()}>
            {busy ? 'Sending' : before.length > 0 ? 'Send the new version' : 'Send it'}
          </Button>
        )}
        <Button variant={canSend ? 'plain' : 'primary'} disabled={!ready} onClick={() => void save()}>
          Save the file
        </Button>
        {before.length > 0 && <Button onClick={onClose}>Cancel</Button>}
      </div>
      {canSend && (
        <p className={styles.hint}>
          We look at each sheet before it becomes public. You can delete it here later, but not the copies that others
          have made by then, nor what the reader has learned from it.{' '}
          <a href="/score-sheet-privacy/" target="_blank" rel="noreferrer">
            What happens to your sheet
          </a>
        </p>
      )}
    </div>
  );
}

function PartPicker({ photo, part, onChange }: { photo: Blob; part: Quad; onChange: (part: Quad) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  return (
    <figure className={styles.part}>
      <figcaption>
        Drag the corners so that all moves are inside, and the names are outside. Only what is inside will be sent.
      </figcaption>
      <div ref={frame} className={gridStyles.frame}>
        <BlobImage blob={photo} alt="Your photo, with the part that will be sent" />
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          <path className={gridStyles.outside} d={`M0 0H1V1H0Z M${toPoints(part).replaceAll(' ', ' L')}Z`} />
          <polygon points={toPoints(part)} />
        </svg>
        <CornerHandles frame={frame} corners={part} onMove={onChange} onDone={onChange} />
      </div>
    </figure>
  );
}

/** A first guess at where the moves are. Names are mostly in the upper third. */
function partOf({ reading }: Sheet): Quad {
  const { x, y, width, height } = reading.detected
    ? sharedArea(reading.form, reading.blocks).box
    : { x: 0.04, y: 0.34, width: 0.92, height: 0.62 };
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}
