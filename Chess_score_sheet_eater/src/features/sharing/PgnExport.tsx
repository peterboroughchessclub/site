import { useState } from 'react';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { tagOf } from '../../core/chess/game';
import { exportPgn } from '../../core/chess/pgn';
import { downloadText } from './download';
import { GameFields } from './GameFields';
import styles from './PgnPage.module.css';

export function PgnExport() {
  const { game } = useSession();
  // Remembers which text was copied, so the message goes away once the PGN changes.
  const [copy, setCopy] = useState<{ pgn: string; ok: boolean } | null>(null);
  const pgn = exportPgn(game);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(pgn);
      setCopy({ pgn, ok: true });
    } catch {
      setCopy({ pgn, ok: false });
    }
  }

  async function handleShare() {
    try {
      await navigator.share({ title: 'Chess game', text: pgn });
    } catch (error) {
      // Closing the share menu also ends up here, and is not worth a message.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        console.error('Sharing failed:', error);
        setCopy({ pgn, ok: false });
      }
    }
  }

  return (
    <section className={styles.panel}>
      <h2>Export the current game</h2>
      <div className={styles.fields}>
        <TagField tag="White" />
        <TagField tag="Black" />
        <GameFields />
        <TagField tag="Site" />
      </div>
      <pre className={styles.preview} aria-label="PGN preview" tabIndex={0}>
        {pgn}
      </pre>
      <div className={styles.actions}>
        <Button variant="primary" onClick={() => void handleCopy()}>
          Copy PGN
        </Button>
        <Button onClick={() => downloadText('game.pgn', pgn, 'application/x-chess-pgn')}>
          Download
        </Button>
        {/* Opens the phone's own menu. Many computers do not have one. */}
        {'share' in navigator && <Button onClick={() => void handleShare()}>Share</Button>}
      </div>
      {copy?.pgn === pgn &&
        (copy.ok ? (
          <Notice>PGN copied.</Notice>
        ) : (
          <Notice tone="error">
            The browser blocked this. Use Download, or select the text above.
          </Notice>
        ))}
    </section>
  );
}

function TagField({ tag }: { tag: string }) {
  const { game } = useSession();
  const dispatch = useSessionDispatch();
  return (
    <div>
      <label htmlFor={`tag-${tag}`}>{tag}</label>
      <input
        id={`tag-${tag}`}
        autoComplete="off"
        value={tagOf(game, tag)}
        // PGN writes an unknown value as "?".
        onChange={({ target }) => dispatch({ type: 'tagChanged', tag, value: target.value || '?' })}
      />
    </div>
  );
}
