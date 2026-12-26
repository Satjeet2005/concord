import { MastersImport } from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { Hono } from 'hono';
import { requireCiToken } from '../auth';
import { makeDb } from '../db/client';
import type { Env } from '../env';
import { importMasters, masterCounts } from '../masters/import';
import { routePolicy } from '../pipeline/policy';
import { sweepHolds } from '../pipeline/steps';
import { problem } from '../problem';

export const masters = new Hono<{ Bindings: Env }>()
  .use('*', requireCiToken)

  .post('/import', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = MastersImport.safeParse(body);
    if (!parsed.success) {
      return problem(
        c,
        400,
        'VALIDATION_FAILED',
        'The import body does not match the masters format.',
        {
          errors: parsed.error.issues
            .slice(0, 10)
            .map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      );
    }
    const db = makeDb(c.env.DB);
    const counts = await importMasters(db, parsed.data, c.env.HASH_PEPPER);
    // New receipts can end a hold: re-route every on_hold invoice whose hold has run out (decision 0021).
    if ((parsed.data.grns?.length ?? 0) > 0) {
      await sweepHolds({ db, routePolicy, report: () => {} }, pacificDate(Date.now()));
    }
    return c.json(counts);
  })

  .get('/counts', async (c) => c.json(await masterCounts(makeDb(c.env.DB))));
