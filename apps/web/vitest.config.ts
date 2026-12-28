import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: tests do not need the React Router plugin.
export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    // The production-build proof runs on its own (`pnpm test:build`): see vitest.build.config.ts.
    exclude: ['test/prod-build.test.tsx', 'node_modules/**'],
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    css: false,
    // jsdom renders the 45-row queue and the gallery slowly when the whole workspace's tests run at once.
    testTimeout: 20_000,
    // Leave room for the backend session's tests on the same machine.
    maxWorkers: 2,
    reporters: ['default', './test/slow-reporter.ts'],
  },
});
