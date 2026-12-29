import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { describeSheet, packSheet, sharedArea } from '../../core/scoresheet/shared-sheet';
import { pictureOfMoves } from '../../services/pictures';
import type { FoundGame } from '../../services/reconstruction/messages';
import {
  canSend,
  deleteSheet,
  ownWriterId,
  randomId,
  sendSheet,
  sentSheets,
  type SentSheet,
} from '../../services/shared-sheets';
import type { Sheet } from '../scan/useSheets';
import { downloadBlob } from '../sharing/download';
import styles from './VerifiedSheet.module.css';

interface VerifiedSheetProps {
  gameId: string;
  /** Which of the two players' sheets this is, and whether there are two. */
  index: number;
  several: boolean;
  sheet: Sheet;
  found: FoundGame;
}

/** Offers to keep a checked sheet as an example, for testing or training the reader. */
export function VerifiedSheet(props: VerifiedSheetProps) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(() =>
    sentSheets().find(({ gameId, sheet }) => gameId === props.gameId && sheet === props.index),
  );
  return (
    <section className={styles.section}>
      <h3>Help it read better</h3>
      <p className={styles.hint}>A checked sheet shows the app how people really write. Names are left out.</p>
      {sent && <Sent sent={sent} onDeleted={() => setSent(undefined)} />}
      {!open && !sent && (
        <div className={styles.actions}>
          <Button onClick={() => setOpen(true)}>
            Save as verified sheet{props.several && ` (sheet ${props.index + 1})`}
          </Button>
        </div>
      )}
      {open && (
        <VerifyForm
          {...props}
          onSent={(now) => {
            setSent(now);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}

function Sent({ sent, onDeleted }: { sent: SentSheet; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await deleteSheet(sent);
      onDeleted();
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }
  return (
    <>
      <Notice>
        You shared this sheet. Thank you!
        <Button disabled={busy} onClick={() => void remove()}>
          Delete the shared copy
        </Button>
      </Notice>
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
}

interface VerifyFormProps extends VerifiedSheetProps {
  onSent: (sent: SentSheet) => void;
  onClose: () => void;
}

function VerifyForm({ gameId, index, sheet, found, onSent, onClose }: VerifyFormProps) {
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null);
  const [checked, setChecked] = useState(false);
  const [nameless, setNameless] = useState(false);
  const [writer, setWriter] = useState<'me' | 'other' | null>(null);
  const [permitted, setPermitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The same for every try, so that a second one does not make a second sheet. */
  const [ids] = useState(() => ({ id: randomId(), key: randomId() }));
  const { photo, reading } = sheet;

  useEffect(() => {
    let url: string | null = null;
    let left = false;
    pictureOfMoves(photo, sharedArea(reading.form, reading.blocks)).then(
      (blob) => {
        if (left) return;
        url = URL.createObjectURL(blob);
        setPicture({ blob, url });
      },
      (failure: unknown) => {
        console.error('The picture could not be made:', failure);
        if (!left) setError('The picture could not be made.');
      },
    );
    return () => {
      left = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo, reading]);

  const ready = picture !== null && checked && nameless && writer !== null && permitted && !busy;

  /** Permission for one person's handwriting is not permission for another's. */
  function chooseWriter(next: 'me' | 'other') {
    if (next !== writer) setPermitted(false);
    setWriter(next);
  }

  function makeFile(blob: Blob): Blob {
    const description = describeSheet({
      id: ids.id,
      savedOn: new Date().toISOString().slice(0, 10),
      form: reading.form.id,
      box: sharedArea(reading.form, reading.blocks).box,
      corners: reading.blocks.map(({ corners }) => corners),
      notation: found.notations[index] ?? 'algebraic',
      moves: found.moves,
      sheet: index,
      cells: reading.cells,
      writer: writer === 'me' ? ownWriterId() : null,
    });
    return packSheet(description, blob);
  }

  function save() {
    if (!picture) return;
    downloadBlob(`${ids.id.slice(0, 8)}.scoresheet`, makeFile(picture.blob));
    setSaved(true);
  }

  async function send() {
    if (!picture) return;
    setBusy(true);
    setError(null);
    const sent = { ...ids, gameId, sheet: index };
    try {
      await sendSheet(sent, makeFile(picture.blob));
      onSent(sent);
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <div className={styles.form}>
      {picture && (
        <figure className={styles.picture}>
          <img src={picture.url} alt="The part of your sheet that will be saved" />
          <figcaption>Only this part of the photo is used.</figcaption>
        </figure>
      )}
      <label className={styles.choice}>
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
        I compared every move with the sheet, and they are right.
      </label>
      <label className={styles.choice}>
        <input type="checkbox" checked={nameless} onChange={(event) => setNameless(event.target.checked)} />
        The picture shows no names or anything else private.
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
          onChange={(event) => setPermitted(event.target.checked)}
        />
        <span>
          <strong>
            {writer === 'other'
              ? 'The person who wrote this sheet gives permission'
              : 'I give permission'}
          </strong>{' '}
          to test and train the reader with this picture and its moves, and to publish them for anyone to see.{' '}
          {writer === 'other' ? 'That person is' : 'I am'} 18 or older.
        </span>
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      {saved && <Notice>Saved to your downloads. Nothing was sent.</Notice>}
      <div className={styles.actions}>
        {canSend && (
          <Button variant="primary" disabled={!ready} onClick={() => void send()}>
            {busy ? 'Sending' : 'Send it'}
          </Button>
        )}
        <Button variant={canSend ? 'plain' : 'primary'} disabled={!ready} onClick={save}>
          Save the file
        </Button>
        <Button onClick={onClose}>Close</Button>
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

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));
