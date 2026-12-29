import { defineConfig } from 'vitest/config';

/** For `npm run measure`. Measurements report numbers; they do not pass or fail. */
export default defineConfig({
  test: {
    include: ['measure/**/*.measure.ts'],
    testTimeout: 600_000,
    disableConsoleIntercept: true,
  },
});
