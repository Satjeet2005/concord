import { defineConfig } from 'drizzle-kit';

// `pnpm --filter @concord/api db:generate` writes SQL into ./migrations. wrangler applies those
// files (migrations_dir in wrangler.jsonc); drizzle-kit never connects to a database here.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './migrations',
});
