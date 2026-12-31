import { useEffect, useRef, useState } from 'react';
import { messageOf } from '../../core/message-of';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import type { ConnectEngine } from '../../services/engine-client';
import { connectMainThread, connectWorker } from '../../services/stockfish';
import { runExperiment, type Result, type Task } from './experiment';
import styles from './LabPage.module.css';

const TASKS: readonly { id: string; name: string; explanation: string; task: Task }[] = [
  {
    id: 'search',
    name: 'Search that pauses',
    explanation:
      'A normal 4-second search. The engine stops for a moment about 20 times a second to check for messages.',
    task: {
      commands: ['position startpos moves e2e4 e7e5 g1f3 b8c6', 'go movetime 4000'],
      ends: /^bestmove/,
    },
  },
  {
    id: 'count',
    name: 'Count that never pauses',
    explanation:
      'Counts every possible sequence of six moves after 1. e4 e5. It runs from start to finish without a break.',
    task: {
      commands: ['position startpos moves e2e4 e7e5', 'go perft 6'],
      ends: /^Nodes searched/,
    },
  },
];

const PLACES: readonly { id: string; name: string; connect: ConnectEngine }[] = [
  { id: 'worker', name: 'Web Worker', connect: connectWorker },
  { id: 'main', name: 'Main thread', connect: connectMainThread },
];

export function LabPage() {
  const [running, setRunning] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [error, setError] = useState<string | null>(null);
  const dot = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  // Leaving the page ends whatever is running.
  useEffect(() => () => abort.current?.abort(), []);

  async function run(key: string, connect: ConnectEngine, task: Task) {
    setRunning(key);
    setError(null);
    abort.current = new AbortController();
    // Moving the dot directly, not through state, keeps React out of the measurement.
    const moveDot = (elapsed: number) => {
      const position = (1 - Math.cos(elapsed / 400)) / 2;
      dot.current?.style.setProperty('--position', String(position));
    };
    try {
      const result = await runExperiment(connect, task, moveDot, abort.current.signal);
      setResults((previous) => ({ ...previous, [key]: result }));
    } catch (failure) {
      setError(messageOf(failure));
    }
    setRunning(null);
  }

  return (
    <div className={styles.page}>
      <h1>Worker or main thread?</h1>
      <p className={styles.intro}>
        Each button runs the same Stockfish WebAssembly. Watch the dot, and try typing in the box
        while it runs.
      </p>

      <div className={styles.track} aria-hidden="true">
        <div ref={dot} className={styles.dot} />
      </div>
      <input aria-label="Try typing here" placeholder="Try typing here" />

      {error && <Notice tone="error">{error}</Notice>}

      {TASKS.map(({ id: taskId, name, explanation, task }) => (
        <section key={taskId}>
          <h2>{name}</h2>
          <p className={styles.intro}>{explanation}</p>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Where it runs</th>
                  <th scope="col">Frames per second</th>
                  <th scope="col">Longest freeze</th>
                  <th scope="col">Time taken</th>
                </tr>
              </thead>
              <tbody>
                {PLACES.map(({ id: placeId, name: place, connect }) => {
                  const key = `${taskId}-${placeId}`;
                  const result = results[key];
                  return (
                    <tr key={placeId}>
                      <th scope="row">
                        <Button
                          disabled={running !== null}
                          onClick={() => void run(key, connect, task)}
                        >
                          {running === key ? 'Running…' : place}
                        </Button>
                      </th>
                      <td>{result ? Math.round(result.framesPerSecond) : '–'}</td>
                      <td>{result ? `${Math.round(result.longestGapMs)} ms` : '–'}</td>
                      <td>{result ? `${(result.tookMs / 1000).toFixed(1)} s` : '–'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <p className={styles.intro}>
        WebAssembly provides the speed and the worker keeps the page responsive. Most libraries,
        including those for images and handwriting, behave like the second experiment.
      </p>
    </div>
  );
}
