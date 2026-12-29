/**
 * Completes the list of licences that Vite writes. Vite leaves out the packages that only the
 * workers use, and those ask for their notices to be published too.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

export const LICENCES = 'licences.txt';

/** ONNX Runtime's package comes without its licence text. This is the one in its repository. */
const ONNX_RUNTIME = `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

export function licences(): Plugin {
  let root = '';
  let folder = '';
  return {
    name: 'licences',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      folder = resolve(root, config.build.outDir);
    },
    closeBundle() {
      const text = (path: string) => readFileSync(join(root, 'node_modules', path), 'utf8');
      const add = (name: string, licence: string, words: string) =>
        appendFileSync(join(folder, LICENCES), `\n## ${name} (${licence})\n\n${words}`);
      add('onnxruntime-web', 'MIT', ONNX_RUNTIME);
      add('@dnd-kit, part of react-chessboard', 'MIT', text('@dnd-kit/core/LICENSE'));
      add('@techstark/opencv-js', 'Apache-2.0', text('@techstark/opencv-js/LICENSE'));
    },
  };
}
