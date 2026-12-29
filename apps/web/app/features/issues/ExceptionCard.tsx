import { ShieldAlert, TriangleAlert } from 'lucide-react';
import { DiffTable } from '../../components/data/DiffTable';
import { HatchedStepChart } from '../../components/data/HatchedStepChart';
import { CitationChip } from '../../components/ui/CitationChip';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { StatusPill } from '../../components/ui/StatusPill';
import { vendorText } from '../../components/ui/VendorLabel';
import { cn } from '../../lib/cn';
import { codeLabel, codeTone } from '../../lib/codes';
import { formatDate, formatInr, formatQty } from '../../lib/money';
import type { ExceptionDetail, InvoiceListItem } from '../../lib/types';
import { ACTION_LABEL, citationLabel, factLabel, factValue } from './facts';

type Facts = ExceptionDetail['facts'];
const num = (f: Facts, k: string) => (typeof f[k] === 'number' ? (f[k] as number) : null);
const str = (f: Facts, k: string) => (typeof f[k] === 'string' ? (f[k] as string) : null);

/** Horizontal bars on one scale: what the PO or receipt allows against what this invoice would bill. */
function QtyBars({
  limitLabel,
  limitMilli,
  billedBeforeMilli,
  thisMilli,
}: {
  limitLabel: string;
  limitMilli: number;
  billedBeforeMilli: number;
  thisMilli: number;
}) {
  const total = billedBeforeMilli + thisMilli;
  const max = Math.max(limitMilli, total, 1);
  const w = (v: number) => `${(v / max) * 100}%`;
  return (
    <figure
      className="m-0 space-y-3"
      aria-label={`${limitLabel} ${formatQty(limitMilli)}, billed with this invoice ${formatQty(total)}`}
    >
      <div>
        <p className="mb-1 flex justify-between text-[12.5px] text-ink-secondary">
          <span>{limitLabel}</span>
          <span className="tabular-nums">{formatQty(limitMilli)}</span>
        </p>
        <div className="h-3 rounded-full bg-tray">
          <div className="h-3 rounded-full bg-proven-block" style={{ width: w(limitMilli) }} />
        </div>
      </div>
      <div>
        <p className="mb-1 flex justify-between text-[12.5px] text-ink-secondary">
          <span>Billed with this invoice</span>
          <span className="tabular-nums font-medium text-ink">{formatQty(total)}</span>
        </p>
        <div className="flex h-3 rounded-full bg-tray">
          {billedBeforeMilli > 0 && (
            <div
              className="h-3 rounded-l-full bg-ink-faint"
              style={{ width: w(billedBeforeMilli) }}
            />
          )}
          <div
            className={cn(
              'h-3 bg-hatch-amber',
              billedBeforeMilli > 0 ? 'rounded-r-full' : 'rounded-full',
            )}
            style={{ width: w(thisMilli) }}
          />
        </div>
        <p className="mt-1 text-[12px] text-ink-muted">
          {billedBeforeMilli > 0 && `${formatQty(billedBeforeMilli)} billed before, `}
          {formatQty(thisMilli)} on this invoice
        </p>
      </div>
    </figure>
  );
}

function Evidence({
  ex,
  item,
  original,
}: {
  ex: ExceptionDetail;
  item: InvoiceListItem;
  original: InvoiceListItem | null;
}) {
  const f = ex.facts;
  switch (ex.code) {
    case 'PRICE_VARIANCE': {
      const inv = num(f, 'invoicePricePaise');
      const po = num(f, 'poPricePaise');
      if (inv === null || po === null) return null;
      return <HatchedStepChart poPaise={po} invoicePaise={inv} />;
    }
    case 'QTY_OVER_RECEIVED': {
      const lim = num(f, 'acceptedMilli');
      const q = num(f, 'qtyMilli');
      const before = num(f, 'billedToDateMilli') ?? 0;
      if (lim === null || q === null) return null;
      return (
        <QtyBars
          limitLabel="Accepted at receipt"
          limitMilli={lim}
          billedBeforeMilli={before}
          thisMilli={q}
        />
      );
    }
    case 'QTY_OVER_ORDERED': {
      const lim = num(f, 'orderedMilli');
      const q = num(f, 'qtyMilli');
      const before = num(f, 'billedToDateMilli') ?? 0;
      if (lim === null || q === null) return null;
      return (
        <QtyBars
          limitLabel="Ordered on the PO"
          limitMilli={lim}
          billedBeforeMilli={before}
          thisMilli={q}
        />
      );
    }
    case 'DUPLICATE_INVOICE': {
      if (!original)
        return (
          <p className="text-[13px] text-ink-muted">The earlier invoice is not in this batch.</p>
        );
      const cell = (i: InvoiceListItem) => ({
        vendor: vendorText(i) ?? 'Unknown vendor',
        no: i.invoiceNumber ?? '—',
        date: i.invoiceDate ? formatDate(i.invoiceDate) : '—',
        total: i.totalPaise === null ? '—' : formatInr(i.totalPaise),
      });
      const a = cell(item);
      const b = cell(original);
      const same = [
        ['vendor', a.vendor === b.vendor],
        ['no', a.no === b.no],
        ['date', a.date === b.date],
        ['total', a.total === b.total],
      ] as const;
      const identical = same.filter(([, ok]) => ok).length;
      return (
        <div>
          <p className="mb-3 flex items-center gap-3 text-[13px] text-ink-secondary">
            <span>
              <span className="font-medium text-ink">
                {identical} of {same.length}
              </span>{' '}
              fields identical to the earlier invoice
            </span>
            <span aria-hidden="true" className="ml-auto flex w-48 gap-1">
              {same.map(([k, ok]) => (
                <span
                  key={k}
                  className={cn(
                    'h-[5px] flex-1 rounded-full',
                    ok ? 'bg-hatch-amber' : 'border border-card-border bg-surface',
                  )}
                />
              ))}
            </span>
          </p>
          <DiffTable
            caption="This invoice against the earlier one"
            mineLabel="This invoice"
            theirsLabel="Earlier invoice"
            rows={[
              { field: 'Vendor', mine: a.vendor, theirs: b.vendor, same: a.vendor === b.vendor },
              { field: 'Invoice number', mine: a.no, theirs: b.no, same: a.no === b.no },
              { field: 'Invoice date', mine: a.date, theirs: b.date, same: a.date === b.date },
              { field: 'Total', mine: a.total, theirs: b.total, same: a.total === b.total },
            ]}
          />
        </div>
      );
    }
    case 'TAX_TYPE_MISMATCH':
      return (
        <div className="space-y-2 text-[13px]">
          <p className="text-ink-secondary">
            Supplier state {str(f, 'supplierState')}, place of supply {str(f, 'placeOfSupply')}.
            Within one state the tax is CGST plus SGST; between states it is IGST.
          </p>
          <dl className="grid grid-cols-3 gap-3">
            {(['cgstPaise', 'sgstPaise', 'igstPaise'] as const).map((k) => (
              <div key={k} className="rounded-[12px] bg-tray px-3 py-2">
                <dt className="font-mono text-[10.5px] uppercase tracking-[0.065em] text-ink-muted">
                  {factLabel(k)}
                </dt>
                <dd className="tabular-nums text-ink">{formatInr(num(f, k) ?? 0)}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case 'GST_RATE_INVALID': {
      const printed = num(f, 'printedTaxPaise');
      const expected = num(f, 'expectedTaxPaise');
      if (printed === null || expected === null) return null;
      return (
        <DiffTable
          caption="Tax expected against tax printed"
          mineLabel="Printed"
          theirsLabel="Expected"
          rows={[
            {
              field: 'Tax',
              mine: formatInr(printed),
              theirs: formatInr(expected),
              same: printed === expected,
            },
          ]}
        />
      );
    }
    default:
      return null;
  }
}

/** Facts that the specialised visual already shows are left out of the list below it. */
const SHOWN_BY_VISUAL: Partial<Record<string, string[]>> = {
  PRICE_VARIANCE: ['invoicePricePaise', 'poPricePaise'],
  DUPLICATE_INVOICE: ['duplicateOf'],
  TAX_TYPE_MISMATCH: ['supplierState', 'placeOfSupply', 'cgstPaise', 'sgstPaise', 'igstPaise'],
  GST_RATE_INVALID: ['printedTaxPaise', 'expectedTaxPaise'],
};

/**
 * One exception: verdict, evidence, facts, the agent's explanation with its verified badge, citations
 * and the suggested action. All fifteen codes render; the ones with a visual get it, the rest get the
 * facts list. Amounts, codes and severity come from the API, never from here.
 */
export function ExceptionCard({
  exception: ex,
  item,
  original,
  bare,
}: {
  exception: ExceptionDetail;
  item: InvoiceListItem;
  original: InvoiceListItem | null;
  /** Inside a card that already has chrome (the Issues halo card): a hairline instead of a card. */
  bare?: 'first' | 'next';
}) {
  const blocked = codeTone(ex.code) === 'blocked';
  const hidden = SHOWN_BY_VISUAL[ex.code] ?? [];
  const facts = Object.entries(ex.facts).filter(([k]) => !hidden.includes(k));
  const resolved = ex.status !== 'open';
  return (
    <article
      aria-label={`${codeLabel(ex.code)}: ${ex.subject}`}
      className={cn(
        bare
          ? bare === 'next' && 'border-t border-row-border pt-6'
          : cn(
              'rounded-card bg-surface p-6',
              // An open exception is the decision to make: the amber halo (DecisionHaloCard).
              !blocked && !resolved
                ? 'border-[1.5px] border-variance-border shadow-decision-halo'
                : 'shadow-card',
            ),
        !bare && blocked && 'border border-blocked-border',
        resolved && 'opacity-70',
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <StatusPill tone={codeTone(ex.code)} icon={blocked ? ShieldAlert : TriangleAlert}>
            {codeLabel(ex.code)}
          </StatusPill>
          <h3 className="text-[22px] font-medium tracking-[-0.02em] text-ink">{ex.subject}</h3>
          <p className="text-[12.5px] text-ink-muted">
            {ex.severity === 'block' ? 'Blocks approval' : 'Needs review'}
            {resolved && ` · ${ex.status}`}
          </p>
        </div>
        <div className="text-right">
          <Eyebrow>At risk</Eyebrow>
          <p className="text-[22px] font-medium tracking-[-0.02em] tabular-nums text-ink">
            {formatInr(ex.amountAtRiskPaise)}
          </p>
        </div>
      </header>

      <div className="mt-5">
        <Evidence ex={ex} item={item} original={original} />
      </div>

      {facts.length > 0 && (
        <dl className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-6 gap-y-3">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="font-mono text-[10.5px] uppercase tracking-[0.065em] text-ink-muted">
                {factLabel(k)}
              </dt>
              <dd className="text-[13.5px] tabular-nums text-ink">{factValue(k, v) || '—'}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-5 rounded-[14px] bg-tray p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <Eyebrow>Explanation</Eyebrow>
          {ex.verified ? (
            <StatusPill tone="proven">Checked against the data</StatusPill>
          ) : (
            <StatusPill tone="variance">Unverified: read with care</StatusPill>
          )}
        </div>
        <p className="text-[14px] leading-relaxed text-ink">{ex.explanation}</p>
        {ex.citations.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Citations">
            {ex.citations.map((c) => (
              <li key={JSON.stringify(c)}>
                <CitationChip>{citationLabel(c)}</CitationChip>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[12.5px] text-ink-secondary">
          Suggested:{' '}
          <span className="font-medium text-ink">{ACTION_LABEL[ex.suggestedAction]}</span>
        </p>
      </div>
    </article>
  );
}
