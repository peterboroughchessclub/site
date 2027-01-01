import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // The colours and the privacy page are shared with the rest of the repository.
  server: { fs: { allow: ['..'] } },
  build: { license: { fileName: 'licences.txt' } },
  test: { environment: 'node', env: { VITE_SERVICE: 'http://service.test' }, include: ['tests/**/*.test.{ts,tsx}'] },
});
