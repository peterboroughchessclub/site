import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { formatLine, formatScore } from '../../core/engine/evaluation';
import type { EngineState } from '../../services/engine-client';
import { LIMITS, LINE_COUNTS, type EngineSettings } from './engine-settings';
import styles from './EnginePanel.module.css';

interface EnginePanelProps {
  engine: EngineState & { retry: () => void };
  settings: EngineSettings;
  gameOver: boolean;
  onChange: (changes: Partial<EngineSettings>) => void;
}

export function EnginePanel({ engine, settings, gameOver, onChange }: EnginePanelProps) {
  const { status, analysis, error } = engine;
  return (
    <section className={styles.panel} aria-label="Engine">
      <div className={styles.header}>
        <label className={styles.toggle}>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(event) => onChange({ enabled: event.target.checked })}
          />
          Stockfish
        </label>
        {settings.enabled && (
          <span className={styles.progress}>
            {status === 'loading' && 'Loading…'}
            {status === 'on' && !gameOver && (analysis ? `Depth ${analysis.depth}` : 'Thinking…')}
          </span>
        )}
      </div>

      {settings.enabled && (
        <>
          <div className={styles.settings}>
            <select
              aria-label="Analysis limit"
              value={settings.limit}
              onChange={(event) => onChange({ limit: event.target.value })}
            >
              {Object.entries(LIMITS).map(([key, { label }]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Number of lines"
              value={settings.lines}
              onChange={(event) => onChange({ lines: Number(event.target.value) })}
            >
              {LINE_COUNTS.map((count) => (
                <option key={count} value={count}>
                  {count === 1 ? '1 line' : `${count} lines`}
                </option>
              ))}
            </select>
          </div>

          {status === 'failed' ? (
            <Notice tone="error">
              {error}
              <Button onClick={engine.retry}>Try again</Button>
            </Notice>
          ) : gameOver ? (
            <p className={styles.note}>The game is over in this position.</p>
          ) : (
            // Space is reserved for every line, so the page does not jump as they arrive.
            <ol className={styles.lines} style={{ minHeight: `${settings.lines * 1.75}rem` }}>
              {analysis?.lines.map(({ score, pv }, index) => {
                const moves = formatLine(analysis.fen, pv);
                return (
                  <li key={index} title={moves}>
                    <span className={styles.score}>{formatScore(score)}</span>
                    <span className={styles.moves}>{moves}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
