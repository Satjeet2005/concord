import { MAX_BLOB_BYTES } from '@concord/contracts';
import { Hono } from 'hono';
import { requireCiToken } from '../auth';
import type { Env } from '../env';
import { problem } from '../problem';
import { D1BlobStore, readLimited } from '../storage';
import { SAMPLE_PREFIX } from './batches';

/** Loads one sample PDF into `blobs` under `samples/{key}`. CI token only; an upsert, so re-runs are safe. */
export const samples = new Hono<{ Bindings: Env }>()
  .use('*', requireCiToken)

  .put('/', async (c) => {
    const key = c.req.header('x-sample-key') ?? '';
    if (!/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+){0,2}$/.test(key) || key.includes('..')) {
      return problem(
        c,
        400,
        'VALIDATION_FAILED',
        'X-Sample-Key must be a short path such as c_0001/invoice_1.pdf.',
      );
    }
    const read = await readLimited(c.req.raw.body, MAX_BLOB_BYTES);
    if ('tooLarge' in read) {
      return problem(
        c,
        413,
        'PAYLOAD_TOO_LARGE',
        `File is over the ${MAX_BLOB_BYTES.toLocaleString('en-US')} byte limit.`,
      );
    }
    const b = read.bytes;
    if (b.byteLength < 5 || String.fromCharCode(...b.slice(0, 5)) !== '%PDF-') {
      return problem(
        c,
        400,
        'VALIDATION_FAILED',
        'The file is not a PDF (it must start with %PDF-).',
      );
    }
    await new D1BlobStore(c.env.DB).put(`${SAMPLE_PREFIX}${key}`, b, { kind: 'pdf' });
    return c.json({ key: `${SAMPLE_PREFIX}${key}`, size: b.byteLength });
  });
