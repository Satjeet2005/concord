import { CreateGrnBody } from '@concord/contracts';
import { pacificDate } from '@concord/core';
import { eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { requireUser, type UserVars } from '../auth';
import { detId } from '../db/ids';
import { grnLines, grns, invoices, poLines, purchaseOrders } from '../db/schema';
import { matchGroup } from '../pipeline/match';
import { sweepHolds } from '../pipeline/steps';
import { problem } from '../problem';
import { reviewDeps } from './invoices';

/** The PO number as invoices and POs are compared: letters and digits only, upper case. */
const compact = (s: string) => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

export const grnRoutes = new Hono<UserVars>().post('/', requireUser, async (c) => {
  const parsed = CreateGrnBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return problem(
      c,
      400,
      'VALIDATION_FAILED',
      'Send { grnNumber, poNumber, receivedDate, lines }.',
    );
  }
  const body = parsed.data;
  const deps = reviewDeps(c.env);
  const { db } = deps;
  const po = (await db.select().from(purchaseOrders)).find(
    (p) => compact(p.poNumber ?? '') === compact(body.poNumber),
  );
  if (!po) return problem(c, 404, 'NOT_FOUND', `No purchase order ${body.poNumber}.`);
  const lines = await db.select().from(poLines).where(eq(poLines.poId, po.id));
  const byNo = new Map(lines.map((l) => [l.lineNo, l.id]));
  for (const l of body.lines) {
    if (!byNo.has(l.poLineNo)) {
      return problem(c, 400, 'VALIDATION_FAILED', `The PO has no line ${l.poLineNo}.`);
    }
    if (l.qtyRejectedMilli > l.qtyReceivedMilli) {
      return problem(
        c,
        400,
        'VALIDATION_FAILED',
        `Line ${l.poLineNo} rejects more than it received.`,
      );
    }
  }
  if (new Set(body.lines.map((l) => l.poLineNo)).size !== body.lines.length) {
    return problem(c, 400, 'VALIDATION_FAILED', 'A PO line appears twice.');
  }
  const [existing] = await db.select().from(grns).where(eq(grns.grnNumber, body.grnNumber));
  if (existing) return problem(c, 409, 'INVALID_STATE', `GRN ${body.grnNumber} already exists.`);

  const grnId = await detId('grn', body.grnNumber);
  await db.insert(grns).values({
    id: grnId,
    grnNumber: body.grnNumber,
    poId: po.id,
    receivedDate: body.receivedDate,
  });
  for (const l of body.lines) {
    await db.insert(grnLines).values({
      id: await detId('grnl', grnId, l.poLineNo),
      grnId,
      poLineId: byNo.get(l.poLineNo) as string,
      qtyReceivedMilli: l.qtyReceivedMilli,
      qtyRejectedMilli: l.qtyRejectedMilli,
    });
  }

  // The new receipt can release held invoices on this PO: evaluate the group again.
  const asOf = pacificDate(deps.now());
  const before = new Map(
    (await db.select().from(invoices).where(eq(invoices.poId, po.id))).map((i) => [i.id, i.status]),
  );
  await matchGroup(deps, `po:${po.id}`, asOf);
  await sweepHolds(deps, asOf);
  const after = await db
    .select()
    .from(invoices)
    .where(inArray(invoices.id, [...before.keys()].length ? [...before.keys()] : ['']));
  const changed = after.filter((i) => before.get(i.id) !== i.status).map((i) => i.id);
  return c.json({ grnId, rematched: before.size, changed }, 201);
});
