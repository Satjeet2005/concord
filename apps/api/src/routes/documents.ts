import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { inScope, requireUserOrVisitor, type UserVars } from '../auth';
import { makeDb } from '../db/client';
import { documents } from '../db/schema';
import { problem } from '../problem';
import { D1BlobStore } from '../storage';

export const documentRoutes = new Hono<UserVars>().get(
  '/:id/pdf',
  requireUserOrVisitor,
  async (c) => {
    const [doc] = await makeDb(c.env.DB)
      .select()
      .from(documents)
      .where(eq(documents.id, c.req.param('id')));
    const bytes = doc ? await new D1BlobStore(c.env.DB).get(doc.blobKey) : null;
    if (doc && !inScope(c.get('user'), doc.batchId)) {
      return problem(c, 404, 'NOT_FOUND', 'No such document.');
    }
    if (!doc || !bytes) return problem(c, 404, 'NOT_FOUND', 'No such document.');
    const name = (doc.filename ?? 'document.pdf').replace(/[^\w.\- ]/g, '_');
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'content-length': String(bytes.byteLength),
        'content-disposition': `inline; filename="${name}"`,
        // Invoices are private to the signed-in user; the browser may keep its copy, no one else may.
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff',
      },
    });
  },
);
