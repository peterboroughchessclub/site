/** Runs the app's own Stockfish files in a Node child process. */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ConnectEngine } from '../../src/services/engine-client';

const ENGINE = 'public/engines/stockfish-19-lite-single';

/** Call `remove` when every engine has been closed. */
export function prepareStockfish(): { connect: ConnectEngine; remove: () => void } {
  // The engine script is CommonJS, but this package is declared as ES modules, so
  // Node will only run a copy with a .cjs extension.
  const folder = mkdtempSync(join(tmpdir(), 'stockfish-'));
  copyFileSync(`${ENGINE}.js`, join(folder, 'engine.cjs'));
  copyFileSync(`${ENGINE}.wasm`, join(folder, 'engine.wasm'));
  return {
    connect: ({ onLine, onError }) => {
      const child = spawn(process.execPath, [join(folder, 'engine.cjs')]);
      createInterface({ input: child.stdout }).on('line', onLine);
      child.on('error', (error) => onError(error.message));
      return {
        send: (command) => child.stdin.write(`${command}\n`),
        close: () => child.kill(),
      };
    },
    remove: () => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}
