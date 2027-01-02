/**
 * Writes app/features/landing/landing-stats.json: every number the landing page shows.
 *
 *   node --import tsx scripts/make-landing-stats.ts          (pnpm landing:stats; runs before the build)
 *
 * Eval numbers come from the committed evals/baseline/dev.json, so they are always regenerated.
 * The sample batch and the price-variance trace case come from the generator output (dev split,
 * CONCORD_DATAGEN_OUT, default ../concord/datagen/out): the generator output is not committed, so when
 * it is missing the `sample` and `trace` blocks already in the JSON are kept. A test fails if the eval
 * block drifts from the baseline. The `heldOut` block comes from the committed T-26b report (the
 * official held-out run, not the post-fix re-score). The test split's data is never read here.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkGstin } from '@concord/core';

const here = import.meta.dirname;
const repo = resolve(here, '../../..');
const outFile = join(here, '../app/features/landing/landing-stats.json');
const traceFile = join(here, '../app/features/landing/landing-trace.json');
const baseline = JSON.parse(readFileSync(join(repo, 'evals/baseline/dev.json'), 'utf8')) as {
  invoices: number;
  metrics: Record<string, number>;
  counts: Record<string, number>;
  gates: Record<string, boolean>;
};

let trace: unknown = existsSync(traceFile) ? JSON.parse(readFileSync(traceFile, 'utf8')) : null;
/** Measured times from the backend's timing note (run 1, fresh batch on the free tier). Kept from the previous JSON when the note is not in this checkout. */
function readTiming() {
  const note = 'docs/evals/timing-sample-runs-2026-12-27.md';
  const file = [join(repo, note), resolve(repo, '../concord', note)].find((f) => existsSync(f));
  if (!file) return null;
  const text = readFileSync(file, 'utf8');
  const per = /Average ingest per invoice[^|]*\|\s*([\d.]+) s/.exec(text);
  const batch = /Batch wall clock[^|]*\|\s*(\d+) s/.exec(text);
  if (!per?.[1] || !batch?.[1]) throw new Error(`${note}: timing rows not found`);
  return { source: note, perInvoiceSeconds: Number(per[1]), sampleBatchSeconds: Number(batch[1]) };
}
/** The replayed sample batch's median wall clock, from the backend's soak note. Null when the note is not in this checkout. */
function readSoak() {
  const note = 'docs/evals/soak-2026-12-28.md';
  const file = [join(repo, note), resolve(repo, '../concord', note)].find((f) => existsSync(f));
  if (!file) return null;
  const p50 = /Wall clock p50\s*\|\s*([\d.]+) s/.exec(readFileSync(file, 'utf8'));
  if (!p50?.[1]) throw new Error(`${note}: the p50 row was not found`);
  return { replayP50Seconds: Number(p50[1]), replaySource: note };
}
/**
 * The held-out result: the official T-26b run (fresh seed, code frozen before the split was read),
 * never the post-fix re-score (`postfix-rescore_*`, not held-out). Read from the committed report.
 */
function readHeldOut() {
  const dir = join(repo, 'docs/evals/t26b');
  const name = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('postfix-rescore'))
    .sort()[0];
  if (!name) throw new Error('docs/evals/t26b: the official T-26b report was not found');
  const r = JSON.parse(readFileSync(join(dir, name), 'utf8')) as {
    split: string;
    metrics: { invoices: number; false_approval_cases: unknown[] };
  };
  if (r.split !== 'test') throw new Error(`${name}: expected the test split, got ${r.split}`);
  return {
    source: `docs/evals/t26b/${name}`,
    invoices: r.metrics.invoices,
    falseApprovals: r.metrics.false_approval_cases.length,
  };
}
const prev = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : {};
const out: Record<string, unknown> = {
  split: 'dev',
  source: 'evals/baseline/dev.json',
  invoices: baseline.invoices,
  metrics: {
    exceptionRecall: baseline.metrics.exception_recall,
  },
  falseApprovals: baseline.counts.false_approvals,
  gatesPassed: Object.values(baseline.gates).every(Boolean),
  heldOut: readHeldOut(),
  sample: prev.sample ? { files: prev.sample.files } : null,
  // The replay figure is the p50 row of the backend's soak note; when the note is not in this checkout the previous JSON's figure is kept.
  timing: (() => {
    const t = readTiming() ?? prev.timing ?? null;
    const soak = readSoak();
    if (!t) return null;
    if (soak) return { ...t, ...soak };
    return prev.timing
      ? {
          ...t,
          replayP50Seconds: prev.timing.replayP50Seconds,
          replaySource: prev.timing.replaySource,
        }
      : t;
  })(),
  codes: prev.codes ?? null,
};

const dataDir = join(
  resolve(repo, process.env.CONCORD_DATAGEN_OUT ?? '../concord/datagen/out'),
  'dev',
);
if (existsSync(join(dataDir, 'labels'))) {
  type Label = {
    caseId: string;
    poNumber: string;
    vendorId: string;
    injections: { type: string; params: Record<string, number | string> }[];
    invoices: {
      docFile: string;
      fields: Record<string, string | number | null>;
      lines: {
        lineNo: number;
        qtyMilli: number;
        unitPricePaise: number;
        poLineNo: number | null;
      }[];
      expectedExceptions: { code: string; subject: string }[];
      expectedRoute: string;
    }[];
  };
  const labels = readdirSync(join(dataDir, 'labels'))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dataDir, 'labels', f), 'utf8')) as Label);

  // The sample batch: the same case selection as scripts/load-samples.ts (default 14 cases).
  const chosen: Label[] = [];
  const seen = new Set<string>();
  for (const l of labels) {
    const types = l.injections.map((i) => i.type);
    const fresh = types.length === 0 ? !seen.has('(clean)') : types.some((t) => !seen.has(t));
    if (!fresh) continue;
    for (const t of types.length ? types : ['(clean)']) seen.add(t);
    chosen.push(l);
    if (chosen.length >= 14) break;
  }
  const files = chosen.reduce((n, l) => {
    const dir = join(dataDir, 'docs', l.caseId);
    return n + (existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.pdf')).length : 0);
  }, 0);
  out.sample = { files };

  const all = labels.flatMap((l) => l.invoices);
  out.codes = new Set(all.flatMap((i) => i.expectedExceptions.map((e) => e.code))).size;

  // One real price-variance case from the sample batch, read from the generator's masters.
  const pick = chosen.find((l) =>
    l.invoices.some((i) => i.expectedExceptions.some((e) => e.code === 'PRICE_VARIANCE')),
  );
  if (pick) {
    const read = <T>(f: string) =>
      JSON.parse(readFileSync(join(dataDir, 'masters', f), 'utf8')) as T;
    const pos =
      read<
        {
          case_id: string;
          po_number: string;
          lines: {
            line_no: number;
            unit_price_paise: number;
            qty_milli: number;
            id: string;
            uom: string;
          }[];
        }[]
      >('purchase_orders.json');
    const grns =
      read<
        {
          case_id: string;
          grn_number: string;
          lines: { po_line_id: string; qty_received_milli: number }[];
        }[]
      >('grns.json');
    const vendors = read<{ id: string; name: string; gstin: string }[]>('vendors.json');
    const po = pos.find((p) => p.case_id === pick.caseId);
    const grn = grns.find((g) => g.case_id === pick.caseId);
    const inv = pick.invoices.find((i) =>
      i.expectedExceptions.some((e) => e.code === 'PRICE_VARIANCE'),
    );
    const vendor = vendors.find((v) => v.id === pick.vendorId);
    const subject = inv?.expectedExceptions.find((e) => e.code === 'PRICE_VARIANCE')?.subject ?? '';
    const lineNo = Number(subject.replace('line:', ''));
    const line = inv?.lines.find((l) => l.lineNo === lineNo);
    const poLine = po?.lines.find((l) => l.line_no === line?.poLineNo);
    const received = grn?.lines.find((g) => g.po_line_id === poLine?.id)?.qty_received_milli;
    const pct = Number(pick.injections.find((i) => i.type === 'price_variance')?.params.pct);
    const gstin = String(inv?.fields.supplier_gstin ?? '');
    const check = checkGstin(gstin);
    if (
      !po ||
      !grn ||
      !inv ||
      !vendor ||
      !line ||
      !poLine ||
      received === undefined ||
      !check.valid ||
      !Number.isFinite(pct)
    ) {
      throw new Error(`trace case ${pick.caseId}: missing data or an invalid GSTIN (${gstin})`);
    }
    trace = {
      caseId: pick.caseId,
      /** The generator's injected price variance, in percent (it labels the case; nothing is computed in the page). */
      variancePct: pct,
      supplier: vendor.name,
      gstin,
      po: {
        number: po.po_number ?? pick.poNumber,
        lineNo,
        qtyMilli: poLine.qty_milli,
        unitPricePaise: poLine.unit_price_paise,
        uom: poLine.uom,
      },
      grn: { number: grn.grn_number, receivedMilli: received, orderedMilli: poLine.qty_milli },
      invoice: {
        number: String(inv.fields.invoice_number),
        qtyMilli: line.qtyMilli,
        unitPricePaise: line.unitPricePaise,
      },
    };
  }
} else if (!prev.sample) {
  console.warn(`No generator output at ${dataDir}: sample and trace left empty.`);
}

writeFileSync(outFile, `${JSON.stringify(out, null, 2)}\n`);
// The trace case carries a real supplier name, so it lives in its own file: the production-build leak
// test exempts exactly this chunk and nowhere else.
writeFileSync(traceFile, `${JSON.stringify(trace, null, 2)}\n`);
console.log(`wrote ${outFile}`);
