import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

export type Db = ReturnType<typeof makeDb>;

export function makeDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

/** One bound-parameter budget per statement: D1 allows 100, so stay under it. */
export const MAX_PARAMS = 90;
