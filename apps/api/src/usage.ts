import { pacificDate } from '@concord/core';
import { sql } from 'drizzle-orm';
import type { Db } from './db/client';
import { modelUsage } from './db/schema';

export interface Usage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Add one request to a model's count for the Pacific-time day it happened on. One atomic upsert on
 * (model, date), so concurrent calls never lose a count and no read-modify-write is needed.
 */
export async function recordUsage(
  db: Db,
  call: { model: string; at: Date | number; inputTokens?: number; outputTokens?: number },
): Promise<void> {
  const input = call.inputTokens ?? 0;
  const output = call.outputTokens ?? 0;
  await db
    .insert(modelUsage)
    .values({
      model: call.model,
      pacificDate: pacificDate(call.at),
      requests: 1,
      inputTokens: input,
      outputTokens: output,
      updatedAt: Number(call.at),
    })
    .onConflictDoUpdate({
      target: [modelUsage.model, modelUsage.pacificDate],
      set: {
        requests: sql`${modelUsage.requests} + 1`,
        inputTokens: sql`${modelUsage.inputTokens} + ${input}`,
        outputTokens: sql`${modelUsage.outputTokens} + ${output}`,
        updatedAt: sql`excluded.updated_at`,
      },
    });
}

export async function usageOn(db: Db, model: string, date: string): Promise<Usage> {
  const row = await db
    .select()
    .from(modelUsage)
    .where(sql`${modelUsage.model} = ${model} AND ${modelUsage.pacificDate} = ${date}`)
    .get();
  return {
    requests: row?.requests ?? 0,
    inputTokens: row?.inputTokens ?? 0,
    outputTokens: row?.outputTokens ?? 0,
  };
}
