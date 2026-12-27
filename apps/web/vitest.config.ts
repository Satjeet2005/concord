import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: tests do not need the React Router plugin.
export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    css: false,
    // jsdom renders the 45-row queue and the gallery slowly when the whole workspace's tests run at once.
    testTimeout: 20_000,
    reporters: ['default', './test/slow-reporter.ts'],
  },
});
