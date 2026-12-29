import type cvModule from '@techstark/opencv-js';
import { createRequire } from 'node:module';

/** The package exports a Promise as its whole module, which Vitest's import cannot wrap. */
export const loadOpenCv = (): typeof cvModule =>
  createRequire(import.meta.url)('@techstark/opencv-js') as typeof cvModule;
