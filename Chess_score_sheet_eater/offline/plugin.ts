/** Adds the service worker to a finished build, with the list of all files in it. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';

export interface OfflineFile {
  /** From the root of the app, such as `assets/index-1a2b.js`. */
  readonly path: string;
  readonly hash: string;
  readonly size: number;
  /** Stored on the first visit. The rest is stored when first used, or on request. */
  readonly core: boolean;
}

const NAME = 'service-worker.js';

export function offline(): Plugin {
  let folder = '';
  return {
    name: 'offline',
    apply: 'build',
    configResolved(config) {
      folder = resolve(config.root, config.build.outDir);
    },
    // After everything, including the files copied from `public`, has been written.
    closeBundle() {
      const script = readFileSync(new URL(NAME, import.meta.url), 'utf8');
      writeFileSync(join(folder, NAME), addFiles(script, listFiles(folder)));
    },
  };
}

export function addFiles(script: string, files: readonly OfflineFile[]): string {
  return script.replace('= __FILES__', () => `= ${JSON.stringify(files)}`);
}

export function listFiles(folder: string): OfflineFile[] {
  const page = readFileSync(join(folder, 'index.html'), 'utf8');
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== NAME)
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      const path = relative(folder, file).split(sep).join('/');
      const contents = readFileSync(file);
      return {
        path,
        hash: createHash('sha256').update(contents).digest('hex').slice(0, 12),
        size: contents.length,
        // What the page names itself is needed to start: its script, its styles, the icons.
        core: path === 'index.html' || page.includes(path),
      };
    });
}
