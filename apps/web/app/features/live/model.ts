import type { GanttStage } from '../../components/data/GanttRow';
import { STAGE_LABEL, STAGES, type Stage, stageOf } from '../../lib/steps';
import type { BatchState, ConcordEvent, InvoiceStatus } from '../../lib/types';

type Doc = BatchState['docs'][string];
type StageInfo = { state: GanttStage['state']; ms?: number };

/**
 * One document's stages for the trace. Step events are the detail (state and milliseconds); where an
 * event was missed (a reconnect between two steps) the synced doc state fills the gap: stages before
 * the current step are done, the current one follows the doc's status, the rest are pending.
 */
export function stagesFor(
  docId: string,
  doc: Doc | undefined,
  events: readonly ConcordEvent[],
): GanttStage[] {
  const seen = new Map<Stage, StageInfo>();
  for (const e of events) {
    if (e.type !== 'step' || e.docId !== docId) continue;
    const st = stageOf(e.step);
    if (!st) continue;
    const state: GanttStage['state'] =
      e.status === 'done' ? 'done' : e.status === 'failed' ? 'paused' : 'running';
    const prev = seen.get(st);
    // A later `done` for a folded step (classify then parse) must not be undone by an earlier one.
    if (prev?.state === 'done' && state === 'running') continue;
    seen.set(st, { state, ...(e.ms !== undefined ? { ms: (prev?.ms ?? 0) + e.ms } : {}) });
  }
  const cur = doc ? stageOf(doc.step) : null;
  const curIdx = cur ? STAGES.indexOf(cur) : -1;
  return STAGES.map((s, i) => {
    const ev = seen.get(s);
    let state: GanttStage['state'] = ev?.state ?? 'pending';
    if (!ev && doc) {
      if (doc.status === 'done' && doc.kind !== 'invoice' && doc.kind !== null)
        state = i <= curIdx ? 'done' : 'pending';
      else if (doc.status === 'done') state = 'done';
      else if (i < curIdx) state = 'done';
      else if (i === curIdx)
        state =
          doc.status === 'failed' ? 'paused' : doc.status === 'running' ? 'running' : 'pending';
    }
    return { key: s, label: STAGE_LABEL[s], state, ...(ev?.ms !== undefined ? { ms: ev.ms } : {}) };
  });
}

export type FeedItem = {
  key: string;
  invoiceId: string;
  status: InvoiceStatus;
  amountAtRiskPaise: number;
  /** True when it came after `batch.done`: another reviewer, or a rule, changed it. */
  afterRun: boolean;
};

/** The invoice.status events, newest first, flagged when they arrived after the batch finished. */
export function feedFrom(events: readonly ConcordEvent[], limit = 8): FeedItem[] {
  let done = false;
  const out: FeedItem[] = [];
  events.forEach((e, i) => {
    if (e.type === 'batch.done') done = true;
    else if (e.type === 'invoice.status')
      out.push({
        key: `${i}`,
        invoiceId: e.invoiceId,
        status: e.status,
        amountAtRiskPaise: e.amountAtRiskPaise,
        afterRun: done,
      });
  });
  return out.reverse().slice(0, limit);
}

/** The last status each invoice reported, so a row shows the newest one before the list refetches. */
export function latestStatus(events: readonly ConcordEvent[]): Map<string, InvoiceStatus> {
  const m = new Map<string, InvoiceStatus>();
  for (const e of events) if (e.type === 'invoice.status') m.set(e.invoiceId, e.status);
  return m;
}
