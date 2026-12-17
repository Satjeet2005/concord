import { defineConfig } from 'vitest/config';

// Plain Node environment for now. The Workers pool (@cloudflare/vitest-pool-workers)
// is wired in at T-15, when the first route needs real bindings.
export default defineConfig({
  test: {
    include: ['apps/*/test/**/*.test.ts', 'packages/*/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
  },
});
