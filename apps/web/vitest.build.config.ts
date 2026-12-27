import { defineConfig } from 'vitest/config';

// The production-build proof: a real `react-router build`, then a scan of the output. Slow (a few
// seconds alone, over ten under load), so it is not part of `pnpm check`. Run it with `pnpm test:build`.
export default defineConfig({
  test: {
    include: ['test/prod-build.test.tsx'],
    environment: 'node',
    testTimeout: 180_000,
  },
});
