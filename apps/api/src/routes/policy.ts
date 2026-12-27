import { Hono } from 'hono';
import { requireCiToken } from '../auth';
import { makeDb } from '../db/client';
import type { Env } from '../env';
import { problem } from '../problem';
import { indexDocs, type RagDoc } from '../rag/search';
import { VectorizeStore } from '../rag/vectorize';
import { WorkersAiEmbedder } from '../rag/workers-ai';

const MAX_DOCS = 5;

export const policy = new Hono<{ Bindings: Env }>()
  .use('*', requireCiToken)
  .post('/reindex', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { docs?: RagDoc[] } | null;
    const docs = body?.docs;
    const valid =
      Array.isArray(docs) &&
      docs.length > 0 &&
      docs.every(
        (d) =>
          (d.docType === 'policy' || d.docType === 'contract') &&
          typeof d.markdown === 'string' &&
          (d.docType === 'policy' || typeof d.vendorId === 'string'),
      );
    if (!valid || !docs) {
      return problem(
        c,
        400,
        'VALIDATION_FAILED',
        'Send { docs: [{ docType, vendorId?, markdown }] }.',
      );
    }
    if (docs.length > MAX_DOCS) {
      return problem(
        c,
        413,
        'PAYLOAD_TOO_LARGE',
        `At most ${MAX_DOCS} documents per request (subrequest budget).`,
      );
    }
    const embedder = new WorkersAiEmbedder(c.env.AI, makeDb(c.env.DB));
    const { chunks } = await indexDocs(
      { embedder, store: new VectorizeStore(c.env.POLICY_INDEX) },
      docs,
    );
    return c.json({ chunks }, 202);
  });
