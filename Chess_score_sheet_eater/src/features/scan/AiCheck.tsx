import { useState } from 'react';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import type { Game } from '../../core/chess/game';
import { opinionsOn, readAnswer, writeQuestion, type Asked, type Opinion } from '../../core/reconstruction/second-opinion';
import type { GrayImage } from '../../core/scoresheet/image';
import { cellId } from '../../core/scoresheet/shared-sheet';
import { picturesOfCells } from '../../services/pictures';
import type { FoundGame } from '../../services/reconstruction/messages';
import type { MoveCell } from '../../services/scoresheet/pipeline';
import { downloadBlob } from '../sharing/download';
import styles from './AiCheck.module.css';

interface AiCheckProps {
  sheets: readonly (readonly MoveCell[])[];
  found: FoundGame;
  game: Game;
  doubtful: readonly number[];
  known: number;
  busy: boolean;
  onConfirm: (ply: number) => void;
  onCorrect: (ply: number, san: string) => void;
}

interface AskedCell extends Asked {
  readonly images: readonly GrayImage[];
}

/** The moves that are on a sheet, labelled as they are numbered there. */
function askable({ moves }: FoundGame, sheets: AiCheckProps['sheets']): AskedCell[] {
  const used = new Set<string>();
  return moves.flatMap((move, ply) => {
    const cells = move.cells.flatMap((cell, sheet) => (cell === null ? [] : (sheets[sheet]?.[cell] ?? [])));
    const [first] = cells;
    if (!first) return [];
    const label = cellId(first.number, first.side);
    // Two sheets can number the same move differently.
    if (used.has(label)) return [];
    used.add(label);
    return [{ ply, label, images: cells.map(({ image }) => image) }];
  });
}

/**
 * A second opinion from an AI that the user already has. The app cannot use their account, so
 * they carry the question there and the answer back. See docs/architecture.md.
 */
export function AiCheck(props: AiCheckProps) {
  const { sheets, found, game, doubtful, busy } = props;
  const [open, setOpen] = useState(false);
  const [everything, setEverything] = useState(false);
  const [answer, setAnswer] = useState('');

  if (!open) {
    return (
      <div className={styles.actions}>
        <Button disabled={busy} onClick={() => setOpen(true)}>
          Check with my AI
        </Button>
      </div>
    );
  }

  const cells = askable(found, sheets);
  const doubts = cells.filter(({ ply }) => doubtful.includes(ply));
  const asked = everything || doubts.length === 0 ? cells : doubts;
  // Read against all moves: once some are settled, they are no longer asked about.
  const opinions = opinionsOn(game, cells, readAnswer(answer));

  return (
    <section className={styles.panel} aria-label="Check with my AI">
      <h3>Check with my AI</h3>
      <p className={styles.hint}>
        Send the question to Claude, ChatGPT or another AI that can see pictures, then bring back its answer. That company
        will see the handwriting of these moves and the game, but no names.
      </p>
      {doubts.length > 0 && (
        <label className={styles.what}>
          Ask about
          <select value={everything ? 'all' : 'doubts'} onChange={(event) => setEverything(event.target.value === 'all')}>
            <option value="doubts">
              {doubts.length === 1 ? 'the move in doubt' : `the ${doubts.length} moves in doubt`}
            </option>
            <option value="all">all {cells.length} moves</option>
          </select>
        </label>
      )}
      {asked.length > 0 ? (
        <Question asked={asked} text={writeQuestion(game, asked, found.notations[0] ?? 'algebraic')} />
      ) : (
        <Notice>None of these moves is on a sheet.</Notice>
      )}
      <label className={styles.answer}>
        Paste the answer here
        <textarea
          rows={5}
          value={answer}
          placeholder="12w: Nf3"
          onChange={(event) => setAnswer(event.target.value)}
        />
      </label>
      {answer.trim() !== '' && <Answers {...props} opinions={opinions} />}
      <div className={styles.actions}>
        <Button onClick={() => setOpen(false)}>Close</Button>
      </div>
    </section>
  );
}

function Question({ asked, text }: { asked: readonly AskedCell[]; text: string }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const makeFiles = async () =>
    (await picturesOfCells(asked)).map((blob, n) => new File([blob], `moves-${n + 1}.png`, { type: 'image/png' }));

  async function attempt(work: () => Promise<string | null>, onFailure: string) {
    try {
      const done = await work();
      setMessage(done === null ? null : { ok: true, text: done });
    } catch (error) {
      // Closing the share menu also ends up here, and is not worth a message.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error(onFailure, error);
      setMessage({ ok: false, text: onFailure });
    }
  }

  const copy = () =>
    attempt(async () => {
      await navigator.clipboard.writeText(text);
      return 'Question copied. Paste it into your AI, and add the picture.';
    }, 'The browser blocked this. Select the question below and copy it.');
  const save = () =>
    attempt(async () => {
      const files = await makeFiles();
      files.forEach((file) => downloadBlob(file.name, file));
      return files.length > 1 ? `${files.length} pictures saved.` : 'Picture saved.';
    }, 'The picture could not be made.');
  const share = () =>
    attempt(async () => {
      const files = await makeFiles();
      if (!navigator.canShare({ files })) throw new Error('Files cannot be shared');
      // Many apps take the pictures and drop the text, so it is on the clipboard as well.
      const copied = await navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
      await navigator.share({ files, text });
      return copied ? 'If the question did not arrive with the picture, paste it.' : null;
    }, 'Sharing did not work. Copy the question and save the picture instead.');

  return (
    <>
      <div className={styles.actions}>
        {'canShare' in navigator && (
          <Button variant="primary" onClick={() => void share()}>
            Share with an app
          </Button>
        )}
        <Button onClick={() => void copy()}>Copy the question</Button>
        <Button onClick={() => void save()}>Save the picture</Button>
      </div>
      {message && <Notice tone={message.ok ? 'info' : 'error'}>{message.text}</Notice>}
      <p className={styles.hint}>
        Open{' '}
        <a href="https://claude.ai/new" target="_blank" rel="noreferrer">
          Claude
        </a>{' '}
        or{' '}
        <a href="https://chatgpt.com/" target="_blank" rel="noreferrer">
          ChatGPT
        </a>
      </p>
      <details>
        <summary>Show the question</summary>
        <pre className={styles.question} tabIndex={0}>
          {text}
        </pre>
      </details>
    </>
  );
}

function Answers({ opinions, known, busy, onConfirm, onCorrect }: AiCheckProps & { opinions: readonly Opinion[] }) {
  /** Those the user has looked at and does not want. */
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  if (opinions.length === 0) {
    return <Notice tone="error">No moves were found in this. Each line should look like 12w: Nf3.</Notice>;
  }
  const isOpen = ({ ply, label, san, current }: Opinion) =>
    ply >= known && !skipped.includes(label) && san !== null && san !== current;
  // Taking one settles all moves before it, and may change those after it.
  const next = opinions.find(isOpen);
  const agreed = opinions.filter(({ san, current }) => san === current).length;
  return (
    <div className={styles.answers}>
      <p>
        It agrees on {agreed} of {opinions.length}.
        {!next && agreed < opinions.length && ' There is nothing left to choose here.'}
      </p>
      <ul>
        {opinions.map((opinion) => {
          const { label, ply, current, said, san } = opinion;
          if (san === current && ply < known) return null;
          return (
            <li key={label}>
              <span>
                <strong>{label}</strong> {verdict(opinion)}
              </span>
              {san === current && (
                <Button disabled={busy || next?.ply !== undefined && next.ply < ply} onClick={() => onConfirm(ply)}>
                  {current} is right
                </Button>
              )}
              {isOpen(opinion) && san !== null && (
                <>
                  <Button disabled={busy || opinion !== next} onClick={() => onCorrect(ply, san)}>
                    Use {san}
                  </Button>
                  <Button disabled={busy} onClick={() => setSkipped([...skipped, label])}>
                    Skip
                  </Button>
                </>
              )}
              {san === null && said !== '?' && <span className={styles.hint}>Check this one yourself below.</span>}
            </li>
          );
        })}
      </ul>
      <p className={styles.hint}>
        An AI can be wrong too, so compare with the handwriting. Choosing a move also confirms all the moves before it.
      </p>
    </div>
  );
}

function verdict({ current, said, san }: Opinion): string {
  if (san === current) return `Also reads ${current}.`;
  if (san !== null) return `Reads ${san}, not ${current}.`;
  return said === '?' ? 'Cannot tell.' : `Reads ${said}, which is not possible after the moves so far.`;
}
