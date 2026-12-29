import type { ConnectEngine } from '../../services/engine-client';
import { startFrameMeter, type FrameReport } from './frame-meter';

export interface Task {
  readonly commands: readonly string[];
  /** Matches the line that ends the task. */
  readonly ends: RegExp;
}

export interface Result extends FrameReport {
  readonly tookMs: number;
}

/**
 * Starts an engine, runs one task on it, and measures how well the page kept drawing.
 * Loading is not included in the measurement.
 */
export function runExperiment(
  connect: ConnectEngine,
  task: Task,
  onFrame: (elapsedMs: number) => void,
  signal: AbortSignal,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    let stopMeter: (() => FrameReport) | null = null;
    let startedAt = 0;

    const engine = connect({
      onLine: (line) => {
        if (line === 'uciok') {
          startedAt = performance.now();
          stopMeter = startFrameMeter(onFrame);
          // One frame's grace, so that the page shows the task as running before it starts.
          requestAnimationFrame(() => {
            if (!signal.aborted) task.commands.forEach(engine.send);
          });
        } else if (stopMeter && task.ends.test(line)) {
          const tookMs = performance.now() - startedAt;
          const report = stopMeter();
          engine.close();
          resolve({ ...report, tookMs });
        }
      },
      onError: (message) => {
        stopMeter?.();
        engine.close();
        reject(new Error(message));
      },
    });
    signal.addEventListener('abort', () => {
      stopMeter?.();
      engine.close();
    });
    engine.send('uci');
  });
}
