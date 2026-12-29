import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { offline } from './offline/plugin.ts';
import { screens } from './offline/screens.ts';

export default defineConfig({
  // The app is one folder of the club's website, not a website of its own.
  base: '/Chess_score_sheet_eater/',
  // The copies that `screens` makes come last: they need not be stored for offline use.
  plugins: [react(), offline(), screens()],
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
