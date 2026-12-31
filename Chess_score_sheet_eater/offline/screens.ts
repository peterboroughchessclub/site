/**
 * Gives each screen a page of its own in a finished build.
 *
 * All screens are one page, and the app reads the address itself. A simple host such as GitHub
 * Pages does not know that: it would answer "not found" to someone who opens /board directly.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

/** As in src/app/App.tsx, apart from the first screen. */
export const SCREENS = ['scan', 'board', 'send', 'pgn', 'lab'];

export function screens(): Plugin {
  let folder = '';
  return {
    name: 'screens',
    apply: 'build',
    configResolved(config) {
      folder = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      for (const screen of SCREENS) {
        mkdirSync(join(folder, screen), { recursive: true });
        copyFileSync(join(folder, 'index.html'), join(folder, screen, 'index.html'));
      }
    },
  };
}
