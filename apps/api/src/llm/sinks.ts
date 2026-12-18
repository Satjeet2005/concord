import { pacificDate } from '@concord/core';
import type { Db } from '../db/client';
import { llmCalls } from '../db/schema';
import { recordUsage, usageOn } from '../usage';
import type { LlmLogRow, LlmSink } from './call';

/** The Worker's sink: `llm_calls` rows (upsert on the deterministic id) and `model_usage` counters. */
export function d1Sink(db: Db): LlmSink {
  return {
    async log(row: LlmLogRow) {
      const values = { ...row, cacheHit: row.cacheHit ? 1 : 0 };
      await db
        .insert(llmCalls)
        .values(values)
        .onConflictDoUpdate({ target: llmCalls.id, set: values });
    },
    async requestsOn(model, day) {
      return (await usageOn(db, model, day)).requests;
    },
    async recordRequest(model, at, tokens) {
      await recordUsage(db, { model, at, inputTokens: tokens.input, outputTokens: tokens.output });
    },
  };
}

/** An in-memory sink for scripts and tests. `used` starts the daily counts (Pacific date per model). */
export function memorySink(used: Record<string, number> = {}): LlmSink & {
  rows: LlmLogRow[];
  counts: Map<string, number>;
} {
  const counts = new Map<string, number>(Object.entries(used));
  const rows: LlmLogRow[] = [];
  return {
    rows,
    counts,
    async log(row) {
      rows.push(row);
    },
    async requestsOn(model, day) {
      return counts.get(`${model}|${day}`) ?? counts.get(model) ?? 0;
    },
    async recordRequest(model, at) {
      const k = `${model}|${pacificDate(at)}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    },
  };
}
