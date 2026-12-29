import { existsSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { LICENCES, licences } from './offline/licences.ts';
import { offline } from './offline/plugin.ts';
import { screens } from './offline/screens.ts';

export default defineConfig({
  // The app is one folder of the club's website, not a website of its own.
  base: '/Chess_score_sheet_eater/',
  // `offline` lists all files, so what adds to them comes before it. The copies that `screens` makes come last: they
  // need not be stored for offline use.
  plugins: [react(), licences(), offline(), screens()],
  // The name reader's model is not in the repository, because its licence is unclear. The app offers to read names
  // only where the files are. See training/README.md.
  define: {
    'import.meta.env.VITE_NAME_READER': JSON.stringify(
      existsSync(new URL('public/names/encoder.onnx', import.meta.url)),
    ),
  },
  // The packages in the app ask for their notices to be published with it. Not .md: the website would make a page of it.
  build: { license: { fileName: LICENCES } },
  // Workers are written as ES modules, so they can import like the rest of the app.
  worker: { format: 'es' },
  // These are first imported long after the page loads. If the dev server found them only
  // then, it would reload the page.
  optimizeDeps: { include: ['@techstark/opencv-js', 'onnxruntime-web/wasm'] },
  test: {
    // Pure logic runs in Node; component tests opt in to jsdom with a
    // `// @vitest-environment jsdom` comment. That keeps the core honest: if it
    // touched the DOM, its tests would fail.
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
});
