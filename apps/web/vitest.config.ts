import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: tests do not need the React Router plugin.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    css: false,
  },
});
