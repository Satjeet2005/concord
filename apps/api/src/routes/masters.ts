import { MastersImport } from '@concord/contracts';
import { Hono } from 'hono';
import { requireCiToken } from '../auth';
import { makeDb } from '../db/client';
import type { Env } from '../env';
import { importMasters, masterCounts } from '../masters/import';

export const masters = new Hono<{ Bindings: Env }>();
masters.use('*', requireCiToken);

masters.post('/import', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = MastersImport.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'The import body does not match the masters format.',
          details: parsed.error.issues
            .slice(0, 10)
            .map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      },
      400,
    );
  }
  const counts = await importMasters(makeDb(c.env.DB), parsed.data, c.env.HASH_PEPPER);
  return c.json(counts);
});

masters.get('/counts', async (c) => c.json(await masterCounts(makeDb(c.env.DB))));
