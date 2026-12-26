import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

export type Db = ReturnType<typeof makeDb>;

export function makeDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

/** One bound-parameter budget per statement: D1 allows 100, so stay under it. */
export const MAX_PARAMS = 90;

/** Runs `query` for slices of `ids`, so no statement binds more than the D1 limit, and joins the rows. */
export async function inChunks<T>(
  ids: readonly string[],
  query: (slice: string[]) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += MAX_PARAMS - 10) {
    out.push(...(await query(ids.slice(i, i + MAX_PARAMS - 10))));
  }
  return out;
}
