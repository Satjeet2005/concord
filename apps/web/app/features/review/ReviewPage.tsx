import { HEADER_FIELDS } from '@concord/contracts';
import { ArrowLeft, FileSearch, History, Inbox } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router';
import { type CheckItem, ChecksList } from '../../components/data/ChecksList';
import { ConfidenceBar } from '../../components/data/ConfidenceBar';
import { DataTable } from '../../components/data/DataTable';
import { VendorAvatar } from '../../components/data/VendorAvatar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Skeleton } from '../../components/ui/Skeleton';
import { StatusPill } from '../../components/ui/StatusPill';
import { useCurrentBatchId, useInvoiceDetail, useViewerSource } from '../../data/hooks';
import { itemOf } from '../../lib/adapters';
import { cn } from '../../lib/cn';
import { codeLabel, STATUS_LABEL } from '../../lib/codes';
import { useHeaderSlot } from '../../lib/headerSlot';
import { useHotkeys } from '../../lib/keyboard';
import { formatDate, formatInr, formatQty, formatRateBp } from '../../lib/money';
import { scrollBehavior } from '../../lib/motion';
import { useSession } from '../../lib/session';
import type { CitedValue, DecisionAction, InvoiceDetail } from '../../lib/types';
import { NoBatch } from '../batch/ForeignBatch';
import { DecisionBar } from '../issues/DecisionBar';
import { ExceptionCard } from '../issues/ExceptionCard';
import { DECISION_LABEL, sortExceptions } from '../issues/facts';
import { DocumentViewer, type ViewerField } from '../viewer/DocumentViewer';
import { type EditTarget, FieldEditor } from './FieldEditor';

const HEADER_LABEL: Record<string, string> = {
  invoiceNumber: 'Invoice number',
  invoiceDate: 'Invoice date',
  poNumber: 'PO number',
  supplierName: 'Supplier',
  supplierGstin: 'Supplier GSTIN',
  buyerGstin: 'Buyer GSTIN',
  placeOfSupply: 'Place of supply',
  bankAccount: 'Bank account',
  ifsc: 'IFSC',
  taxableTotal: 'Taxable value',
  cgstTotal: 'CGST',
  sgstTotal: 'SGST',
  igstTotal: 'IGST',
  grandTotal: 'Grand total',
};
const MONEY_FIELDS = new Set(['taxableTotal', 'cgstTotal', 'sgstTotal', 'igstTotal', 'grandTotal']);

/** The extraction confidence gate (PRD): fields under it are the ones to check by eye. */
const GATE = 0.95;
const ROLE_LABEL = { clerk: 'Clerk', manager: 'Manager', cfo: 'CFO' } as const;

function HeaderStat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="whitespace-nowrap text-[12px] leading-tight text-ink-muted">{label}</p>
      <div className="mt-0.5 whitespace-nowrap text-[21px] leading-tight font-medium tracking-[-0.025em] tabular-nums text-ink">
        {children}
      </div>
    </div>
  );
}

function fieldText(name: string, v: CitedValue): string {
  // Text fields show the value as the document prints it ("00134/2026"); `norm` is a matching key.
  if (!MONEY_FIELDS.has(name) && name !== 'invoiceDate' && v.raw) return v.raw;
  if (v.norm === null) return 'Not found';
  if (MONEY_FIELDS.has(name) && typeof v.norm === 'number') return formatInr(v.norm);
  if (name === 'invoiceDate' && typeof v.norm === 'string') return formatDate(v.norm);
  return String(v.norm);
}

/** The normalised key differs from the printed text: shown only where it explains a duplicate. */
const normDiffers = (v: CitedValue) =>
  v.raw !== null && v.norm !== null && String(v.norm) !== v.raw;

type Hover = { active: string | null; set: (k: string | null) => void };

function FieldRow({
  name,
  value,
  hover,
  onEdit,
  showKey = false,
}: {
  name: string;
  value: CitedValue;
  hover: Hover;
  onEdit: () => void;
  /** Show the normalised matching key next to the printed value (a duplicate is explained by it). */
  showKey?: boolean;
}) {
  const label = HEADER_LABEL[name] ?? name;
  return (
    <li
      id={`fld-header.${name}`}
      onMouseEnter={() => hover.set(`header.${name}`)}
      onMouseLeave={() => hover.set(null)}
      className={cn(
        'grid grid-cols-[150px_1fr_auto] items-center gap-3 rounded-[10px] px-2 py-2.5 text-[13px] transition-colors duration-[120ms]',
        hover.active === `header.${name}` && 'bg-action-wash',
      )}
    >
      <span className="text-ink-secondary">{label}</span>
      <span className="min-w-0 truncate tabular-nums text-ink">
        {fieldText(name, value)}
        {value.derived && (
          <span className="ml-2 text-[11.5px] text-ink-muted">
            {MONEY_FIELDS.has(name)
              ? 'summed from HSN rows'
              : name === 'placeOfSupply'
                ? 'derived from the state of supply'
                : 'derived'}
          </span>
        )}
        {showKey && normDiffers(value) && (
          <span className="ml-2 text-[11.5px] text-ink-muted">matched as {String(value.norm)}</span>
        )}
      </span>
      <span className="flex items-center gap-3">
        {value.correctedBy && (
          <StatusPill tone="proven">Corrected by {value.correctedBy}</StatusPill>
        )}
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Edit ${label}`}
          className="rounded-full border border-card-border px-2.5 py-0.5 text-[12px] text-ink-secondary hover:text-ink"
        >
          Edit
        </button>
        {value.norm !== null && !value.grounded && (
          <StatusPill tone="variance">Not found on the page</StatusPill>
        )}
        <ConfidenceBar value={value.confidence} gate={GATE} label={`${label} confidence`} />
      </span>
    </li>
  );
}

type Line = InvoiceDetail['lines'][number];

function LinesTable({ lines, hover }: { lines: Line[]; hover: Hover }) {
  const num = (l: Line, k: string) => l.fields[k]?.norm ?? null;
  return (
    <DataTable
      caption="Invoice lines and the PO line each one matched"
      data={lines}
      getRowId={(l) => String(l.lineNo)}
      columns={[
        { id: 'n', header: '#', width: '36px', cell: (l) => l.lineNo },
        {
          id: 'desc',
          header: 'Item',
          cell: (l) => (
            // biome-ignore lint/a11y/noStaticElementInteractions: pointer-only highlight of the line's boxes; the text itself is the keyboard path
            <span
              id={`fld-line.${l.lineNo}`}
              onMouseEnter={() => hover.set(`line.${l.lineNo}`)}
              onMouseLeave={() => hover.set(null)}
              className={cn(
                '-mx-1 block rounded-[8px] px-1',
                hover.active === `line.${l.lineNo}` && 'bg-action-wash',
              )}
            >
              <span className="block text-ink">{String(num(l, 'description') ?? '')}</span>
              <span className="block text-[12px] text-ink-muted">
                {String(num(l, 'sku') ?? '')} · HSN {String(num(l, 'hsn') ?? '')}
              </span>
            </span>
          ),
        },
        {
          id: 'qty',
          header: 'Qty',
          align: 'right',
          width: '92px',
          cell: (l) => formatQty(Number(num(l, 'quantity') ?? 0), String(num(l, 'uom') ?? '')),
        },
        {
          id: 'price',
          header: 'Unit price',
          align: 'right',
          width: '96px',
          cell: (l) => formatInr(Number(num(l, 'unitPrice') ?? 0)),
        },
        {
          id: 'rate',
          header: 'GST',
          align: 'right',
          width: '56px',
          cell: (l) => formatRateBp(Number(num(l, 'gstRate') ?? 0)),
        },
        {
          id: 'match',
          header: 'PO line',
          width: '112px',
          cell: (l) =>
            l.match ? (
              <span className="text-ink-secondary">
                Line {l.match.poLineNo} · {(l.match.score / 10_000).toFixed(0)}%
              </span>
            ) : (
              <StatusPill tone="variance">No PO line</StatusPill>
            ),
        },
      ]}
    />
  );
}

/**
 * The API reports only the rules that fired (per-check pass results are not in the contract), so the
 * list is the invoice's exceptions: an open one needs a decision, a waived or resolved one is shown
 * as settled. A rule that raised nothing is not listed, and nothing here claims it passed.
 */
function checksFor(d: InvoiceDetail): CheckItem[] {
  return d.exceptions.map((e) => ({
    key: e.id,
    ok: e.status !== 'open',
    label: codeLabel(e.code),
    ...(e.status !== 'open' ? { detail: e.status } : {}),
  }));
}

function Slot({ note }: { note: string }) {
  return (
    <Card className="flex min-h-[420px] flex-col items-center justify-center gap-2 p-8 text-center">
      <FileSearch aria-hidden="true" className="size-8 text-ink-faint" strokeWidth={1.5} />
      <h3 className="text-[15px] font-medium text-ink">Document viewer</h3>
      <p className="max-w-xs text-[13px] text-ink-secondary">{note}</p>
    </Card>
  );
}

const keyLabel = (key: string) => {
  const [scope, a, b] = key.split('.');
  if (scope === 'header') return HEADER_LABEL[a ?? ''] ?? key;
  if (scope === 'line') return `Line ${a} · ${b ?? ''}`;
  return key;
};

export function ReviewPage() {
  const { invoiceId = null } = useParams();
  const navigate = useNavigate();
  const slot = useHeaderSlot();
  const current = useCurrentBatchId();
  const { hasToken } = useSession();
  // No batch and nothing that could open an invoice by link: offer the sample batch, ask for nothing.
  const noBatch = !current.isFixture && current.batchId === null && !hasToken;
  const detail = useInvoiceDetail(noBatch ? null : invoiceId);
  const item = detail.data ? itemOf(detail.data) : null;
  const dupOf = detail.data?.exceptions.find((e) => e.code === 'DUPLICATE_INVOICE')?.facts
    .duplicateOf;
  const dup = useInvoiceDetail(typeof dupOf === 'string' ? dupOf : null);
  const original = dup.data ? itemOf(dup.data) : null;

  const source = useViewerSource(invoiceId, detail.data);
  const [active, setActive] = useState<string | null>(null);
  const hover: Hover = { active, set: setActive };
  const [editing, setEditing] = useState<EditTarget | null>(null);
  // E corrects the field under the pointer (or the one a box click selected).
  const editKeys = useMemo(
    () => [
      {
        key: 'e',
        handler: (e: KeyboardEvent) => {
          if (!active) return;
          const [scope, a] = active.split('.');
          e.preventDefault();
          if (scope === 'header' && a) setEditing({ scope: 'header', name: a });
          else if (scope === 'line' && a) setEditing({ scope: 'line', lineNo: Number(a) });
        },
      },
    ],
    [active],
  );
  useHotkeys(editKeys);
  const viewerFields: ViewerField[] = useMemo(
    () => (source.data?.fields ?? []).map((f) => ({ ...f, label: keyLabel(f.key) })),
    [source.data],
  );
  // A box was clicked: bring its field into view and keep it highlighted.
  const pick = (key: string) => {
    const [scope, a] = key.split('.');
    const el = document.getElementById(scope === 'line' ? `fld-line.${a}` : `fld-${key}`);
    el?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
    setActive(scope === 'line' ? `line.${a}` : key);
  };

  if (detail.status === 'loading') {
    return (
      <div aria-busy="true" className="grid grid-cols-2 gap-6">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (detail.status !== 'ready' || !item) {
    if (noBatch)
      return (
        <Card>
          <NoBatch title="No batch yet">Run the sample batch to review its invoices.</NoBatch>
        </Card>
      );
    return (
      <Card>
        <EmptyState
          icon={Inbox}
          title={
            detail.status === 'unavailable'
              ? 'Invoice details are not available yet'
              : 'Could not load this invoice'
          }
          action={
            <Link to="/queue" className="text-[13.5px] font-medium text-action-ink underline">
              Back to the queue
            </Link>
          }
        >
          {detail.status === 'error'
            ? detail.error.message
            : 'The invoice detail endpoint is not wired to the live API.'}
        </EmptyState>
      </Card>
    );
  }

  const d = detail.data;
  // The master's name when the supplier matched; otherwise the name as printed on the invoice,
  // marked so nobody takes it for a verified vendor.
  const printedName = d.header.supplierName?.raw ?? null;
  const vendorName = d.vendor?.name ?? printedName ?? 'Unknown vendor';
  const notInMaster = d.vendor === null && printedName !== null;
  const grounded = Object.values(d.header).filter((v) => v.norm !== null && v.grounded).length;
  const underGate = Object.values(d.header).filter(
    (v) => v.norm !== null && v.confidence < GATE,
  ).length;
  const headerNode = (
    <div className="flex w-full items-center gap-3.5">
      <h1 className="sr-only">Invoice review</h1>
      <Link
        to="/queue"
        aria-label="Back to the queue"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-surface text-ink shadow-pill transition-colors duration-[120ms] hover:bg-surface-subtle"
      >
        <ArrowLeft aria-hidden="true" className="size-[17px]" strokeWidth={1.7} />
      </Link>
      <VendorAvatar name={vendorName} size={48} />
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-[23px] leading-[1.18] font-medium tracking-[-0.025em] text-ink">
          <span className="truncate">{vendorName}</span>
          {notInMaster && (
            <span className="shrink-0 rounded-full bg-muted-pill px-2.5 py-1 text-[11.5px] font-medium tracking-normal text-ink-secondary">
              not in vendor master
            </span>
          )}
        </h2>
        <p className="truncate text-[13px] text-ink-muted tabular-nums">
          {item.invoiceNumber ?? 'No number'}
          {item.invoiceDate && ` · ${formatDate(item.invoiceDate)}`}
          {d.po && ` · ${d.po.poNumber}`}
          {(d.status === 'approved' || d.status === 'rejected') && ` · ${STATUS_LABEL[d.status]}`}
        </p>
      </div>
      <div className="ml-auto hidden items-center gap-7 xl:flex">
        <HeaderStat label="Invoice total">{formatInr(item.totalPaise ?? 0)}</HeaderStat>
        <HeaderStat label="At risk">{formatInr(d.amountAtRiskPaise)}</HeaderStat>
        <HeaderStat label="Assigned to">
          <span className="flex items-center gap-2 pt-0.5 text-[13.5px] font-medium text-ink">
            <span
              aria-hidden="true"
              className="inline-flex size-[22px] items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-ink-inverse"
            >
              {(d.requiredRole ?? 'any')[0]?.toUpperCase()}
            </span>
            {d.requiredRole ? ROLE_LABEL[d.requiredRole] : 'Any reviewer'}
          </span>
        </HeaderStat>
      </div>
      <Button
        icon={<History aria-hidden="true" className="size-4" strokeWidth={1.65} />}
        onClick={() =>
          document
            .getElementById('rv-decisions')
            ?.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
        }
      >
        Activity
      </Button>
    </div>
  );
  const decidable = ['ready', 'exception', 'on_hold'].includes(d.status);
  const after = (_a: DecisionAction) => {
    navigate('/queue');
  };

  return (
    <div className="space-y-4 pb-28">
      {slot ? createPortal(headerNode, slot) : <Card className="p-4">{headerNode}</Card>}
      {detail.isFixture && (
        <p
          role="note"
          className="rounded-full bg-variance-wash px-4 py-2 text-center text-[12.5px] text-variance-ink"
        >
          Showing generator fixtures, not live data. Confidence, grounding and explanations are
          placeholders.
        </p>
      )}
      <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-start gap-6">
        <div className="sticky top-6">
          {source.status === 'ready' ? (
            <DocumentViewer
              url={source.data.url}
              headers={source.data.headers}
              fields={viewerFields}
              caption={`${item.filename} · ${grounded} fields grounded · ${underGate} under the ${Math.round(GATE * 100)}% gate`}
              activeKey={active}
              onHover={setActive}
              onPick={pick}
            />
          ) : (
            <Slot
              note={
                source.status === 'loading'
                  ? 'Loading the document…'
                  : 'The PDF is not available for this invoice yet. Fields are listed beside it.'
              }
            />
          )}
        </div>
        <div className="space-y-4">
          {d.exceptions.length > 0 && (
            <section aria-label="Exceptions" className="space-y-4">
              {sortExceptions(d.exceptions).map((ex) => (
                <ExceptionCard key={ex.id} exception={ex} item={item} original={original} />
              ))}
            </section>
          )}

          <Card className="p-6" aria-labelledby="rv-checks">
            <h3 id="rv-checks" className="mb-2 text-[15px] font-medium text-ink">
              Checks
            </h3>
            {d.exceptions.length === 0 ? (
              <p className="text-[13px] text-ink-secondary">No rule raised an exception.</p>
            ) : (
              <ChecksList items={checksFor(d)} />
            )}
            {d.po === null && (
              <p className="mt-2 text-[12.5px] text-ink-muted">
                No purchase order, so line, price, quantity and receipt checks did not run.
              </p>
            )}
          </Card>

          <Card className="p-6" aria-labelledby="rv-fields">
            <h3 id="rv-fields" className="mb-1 text-[15px] font-medium text-ink">
              Fields
            </h3>
            <p className="mb-2 text-[12.5px] text-ink-muted">
              What was read from the document. The bar marks the 95% confidence gate.
            </p>
            <ul className="list-none divide-y divide-row-border p-0">
              {HEADER_FIELDS.map((name) => {
                const v = d.header[name];
                return v ? (
                  <FieldRow
                    key={name}
                    name={name}
                    value={v}
                    hover={hover}
                    onEdit={() => setEditing({ scope: 'header', name })}
                    showKey={
                      name === 'invoiceNumber' &&
                      d.exceptions.some((e) => e.code === 'DUPLICATE_INVOICE')
                    }
                  />
                ) : null;
              })}
            </ul>
          </Card>

          <Card className="p-6" aria-labelledby="rv-lines">
            <h3 id="rv-lines" className="mb-2 text-[15px] font-medium text-ink">
              Lines
            </h3>
            <LinesTable lines={d.lines} hover={hover} />
          </Card>

          <Card className="p-6" aria-labelledby="rv-decisions">
            <h3 id="rv-decisions" className="mb-2 text-[15px] font-medium text-ink">
              Decisions
            </h3>
            {d.decisions.length === 0 ? (
              <p className="text-[13px] text-ink-muted">No one has decided on this invoice yet.</p>
            ) : (
              <ol className="list-none space-y-2 p-0">
                {d.decisions.map((x) => (
                  <li key={`${x.createdAt}-${x.actorName}`} className="text-[13px] text-ink">
                    <span className="font-medium">{x.actorName}</span> {DECISION_LABEL[x.action]}
                    {x.reason && <span className="text-ink-secondary"> · {x.reason}</span>}
                    <span className="ml-2 text-[12px] text-ink-muted">
                      {new Date(x.createdAt).toLocaleString('en-IN')}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      {decidable && (
        <DecisionBar
          target={{
            id: d.id,
            status: d.status,
            requiredRole: d.requiredRole,
            amountAtRiskPaise: d.amountAtRiskPaise,
            totalPaise: d.totalPaise,
            holdReason: d.holdReason,
            exceptions: d.exceptions,
            label: vendorName,
          }}
          onDecided={after}
          onStale={detail.reload}
          extra={<Button onClick={() => navigate('/queue')}>Back to queue</Button>}
        />
      )}
      <FieldEditor
        detail={d}
        target={editing}
        onClose={() => setEditing(null)}
        onSaved={detail.replace}
      />
    </div>
  );
}
