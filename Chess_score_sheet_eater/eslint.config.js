import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist', 'node_modules', 'public/engines', 'scoresheets', 'training', '**/.wrangler']),
  js.configs.recommended,
  tseslint.configs.strict,
  reactHooks.configs.flat.recommended,
  {
    // Plain JavaScript that runs in the browser as it is. TypeScript checks names elsewhere.
    files: ['offline/service-worker.js'],
    languageOptions: {
      globals: Object.fromEntries(
        ['self', 'caches', 'fetch', 'URL', 'Request', '__FILES__'].map((name) => [name, 'readonly']),
      ),
    },
  },
  {
    // The architectural rule from docs/architecture.md, enforced by tooling:
    // src/core must not know that React or the UI exists.
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-*', 'react/*', 'react-dom/*'],
              message: 'src/core must stay independent of React.',
            },
            {
              group: ['**/app/**', '**/features/**', '**/components/**'],
              message: 'src/core must not depend on the UI layer.',
            },
          ],
        },
      ],
    },
  },
);
