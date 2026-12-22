import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Mirrors the `@/*` path alias in tsconfig.json. Without it, any module
    // that imports via the alias fails to resolve under vitest only, which
    // looks like a broken test rather than a missing config.
    alias: [
      // ⭐ #385. The tests' own site, so changing src/site.ts breaks none of them.
      { find: /^(@|\.\.)\/site$/, replacement: fileURLToPath(new URL('./tests/fixtures/site.ts', import.meta.url)) },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
    ],
  },
  test: {
    environment: 'node',
    // ⚠️ .tsx as well as .ts. A component test asserting on RENDERED markup has
    // to be JSX, and a pattern that silently does not match it reports "no test
    // files" - or, worse, a green run that skipped the file entirely.
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx', 'src/**/*.test.ts'],
  },
});
