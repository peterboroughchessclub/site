import { useState, type ChangeEvent } from 'react';
import { Link } from 'react-router';
import { newId } from '../../app/library-context';
import { useSessionDispatch } from '../../app/session-context';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { importPgn, type PgnImport as ImportResult } from '../../core/chess/pgn';
import styles from './PgnPage.module.css';

export function PgnImport() {
  const dispatch = useSessionDispatch();
  const [text, setText] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);

  function runImport(pgn: string) {
    const outcome = importPgn(pgn);
    setResult(outcome);
    if (outcome.ok) {
      dispatch({ type: 'gameOpened', id: newId(), keep: true, game: outcome.game });
    }
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const contents = await file.text();
      setText(contents);
      runImport(contents);
    } catch {
      setResult({ ok: false, error: `${file.name} could not be opened.` });
    }
    // Lets the same file be chosen again after it has been edited.
    input.value = '';
  }

  return (
    <section className={styles.panel}>
      <h2>Import a game</h2>
      <div>
        <label htmlFor="pgn-file">Choose a PGN file</label>
        <input id="pgn-file" type="file" accept=".pgn,.txt" onChange={(event) => void handleFile(event)} />
      </div>
      <div>
        <label htmlFor="pgn-text">Or paste PGN text</label>
        <textarea
          id="pgn-text"
          rows={9}
          spellCheck={false}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setResult(null);
          }}
          placeholder="1. e4 e5 2. Nf3 Nc6"
        />
      </div>
      <div>
        <Button variant="primary" disabled={!text.trim()} onClick={() => runImport(text)}>
          Import
        </Button>
      </div>

      {result && !result.ok && <Notice tone="error">{result.error}</Notice>}
      {result?.ok && (
        <Notice>
          <div>
            <p>
              Imported {result.game.moves.length} moves.{' '}
              <Link to="/board">Open the board</Link>
            </p>
            {result.warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </div>
        </Notice>
      )}
    </section>
  );
}
