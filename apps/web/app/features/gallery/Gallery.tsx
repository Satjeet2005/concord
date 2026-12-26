import { Check, Inbox, Layers, Search } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import fixtures from '../../../test/fixtures/dev.json';
import { ChecksList } from '../../components/data/ChecksList';
import { ConfidenceBar } from '../../components/data/ConfidenceBar';
import { DataTable } from '../../components/data/DataTable';
import { DiffTable } from '../../components/data/DiffTable';
import { GanttRow } from '../../components/data/GanttRow';
import { HatchedStepChart } from '../../components/data/HatchedStepChart';
import { MatchDots, type MatchState } from '../../components/data/MatchDots';
import { KpiStrip, Metric } from '../../components/data/Metric';
import { ProportionalTimeline } from '../../components/data/ProportionalTimeline';
import { ProvenBarChart } from '../../components/data/ProvenBarChart';
import { ProvenStamp } from '../../components/data/ProvenStamp';
import { SegmentedProgress } from '../../components/data/SegmentedProgress';
import { VendorAvatar } from '../../components/data/VendorAvatar';
import { WaffleBar, type WaffleKind, WaffleLegend } from '../../components/data/WaffleBar';
import { Button } from '../../components/ui/Button';
import { Card, DecisionHaloCard, TrayCard } from '../../components/ui/Card';
import { CitationChip } from '../../components/ui/CitationChip';
import { EmptyState } from '../../components/ui/EmptyState';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { HoldToConfirmButton } from '../../components/ui/HoldToConfirmButton';
import { Keycap } from '../../components/ui/Keycap';
import { Drawer, Modal } from '../../components/ui/Overlay';
import { Popover } from '../../components/ui/Popover';
import { RadioCard } from '../../components/ui/RadioCard';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { Skeleton } from '../../components/ui/Skeleton';
import { StatusPill } from '../../components/ui/StatusPill';
import { useToast } from '../../components/ui/Toast';
import type { FixtureDetail } from '../../data/fixtures';
import { formatDate, formatInr } from '../../lib/money';
import type { InvoiceListItem } from '../../lib/types';

/** Shape written by scripts/make-fixtures.ts (JSON inference alone types empty arrays as never[]). */
type Fx = {
  id: string;
  invoiceNumber: string;
  vendorName: string;
  vendorGstin: string;
  invoiceDate: string;
  totalPaise: number;
  status: string;
  amountAtRiskPaise: number;
  exceptionCodes: string[];
  original: {
    invoiceNumber: string;
    invoiceDate: string;
    totalPaise: number;
    lineCount: number;
  } | null;
  lines: unknown[];
  exceptions: { code: string; facts: Record<string, number | string> }[];
};
const all = fixtures.invoices as unknown as { item: InvoiceListItem; detail: FixtureDetail }[];
const invoices: Fx[] = all.map(({ item, detail }) => {
  const dup = detail.exceptions.find((e) => e.code === 'DUPLICATE_INVOICE');
  const orig = dup ? all.find((x) => x.item.id === dup.facts.duplicateOf) : undefined;
  return {
    id: item.id,
    invoiceNumber: item.invoiceNumber ?? '',
    vendorName: item.vendorName ?? '',
    vendorGstin: detail.vendor?.gstin ?? '',
    invoiceDate: item.invoiceDate ?? '',
    totalPaise: item.totalPaise ?? 0,
    status: item.status,
    amountAtRiskPaise: item.amountAtRiskPaise,
    exceptionCodes: item.exceptionCodes,
    original: orig
      ? {
          invoiceNumber: orig.item.invoiceNumber ?? '',
          invoiceDate: orig.item.invoiceDate ?? '',
          totalPaise: orig.item.totalPaise ?? 0,
          lineCount: orig.detail.lines.length,
        }
      : null,
    lines: detail.lines,
    exceptions: detail.exceptions.map((e) => ({ code: e.code, facts: e.facts })),
  };
});

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`g-${title}`} className="space-y-3">
      <h2 id={`g-${title}`} className="text-[20px] font-medium tracking-[-0.02em] text-ink">
        {title}
      </h2>
      <div className="flex flex-wrap items-start gap-4">{children}</div>
    </section>
  );
}

const waffleKind = (s: string): WaffleKind =>
  s === 'approved' ? 'approved' : s === 'ready' ? 'held' : s === 'on_hold' ? 'pending' : 'issue';
const dots = (i: Fx): [MatchState, MatchState, MatchState] => [
  i.exceptionCodes.includes('NO_PO') ? 'missing' : 'matched',
  i.exceptionCodes.includes('NO_PO') ? 'missing' : 'matched',
  i.exceptionCodes.includes('NO_RECEIPT')
    ? 'missing'
    : i.exceptionCodes.some((c) => c.startsWith('QTY'))
      ? 'variance'
      : 'matched',
];

const columns = [
  {
    id: 'vendor',
    header: 'Vendor',
    cell: (i: Fx) => (
      <span className="flex items-center gap-3">
        <VendorAvatar name={i.vendorName ?? '?'} />
        <button type="button" data-row-action className="text-left font-medium text-ink">
          {i.vendorName}
          <span className="block font-mono text-[11.5px] font-normal text-ink-muted">
            {i.invoiceNumber}
          </span>
        </button>
      </span>
    ),
  },
  {
    id: 'match',
    header: 'INV · PO · RCV',
    cell: (i: Fx) => {
      const [a, b, c] = dots(i);
      return <MatchDots inv={a} po={b} rcv={c} />;
    },
  },
  {
    id: 'total',
    header: 'Total',
    align: 'right' as const,
    cell: (i: Fx) => formatInr(i.totalPaise),
  },
  {
    id: 'status',
    header: 'Status',
    cell: (i: Fx) => (
      <StatusPill
        tone={i.status === 'exception' ? 'variance' : i.status === 'on_hold' ? 'neutral' : 'proven'}
      >
        {i.status.replace('_', ' ')}
      </StatusPill>
    ),
  },
];

export function Gallery() {
  const [seg, setSeg] = useState<'needs' | 'rules' | 'all'>('needs');
  const [choice, setChoice] = useState('credit');
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [held, setHeld] = useState(0);
  const { toast } = useToast();

  const dup = invoices.find((i) => i.original);
  const price = invoices.find((i) => i.exceptions.some((e) => e.code === 'PRICE_VARIANCE'));
  const pv = price?.exceptions.find((e) => e.code === 'PRICE_VARIANCE')?.facts as
    | { poPricePaise: number; invoicePricePaise: number }
    | undefined;
  const sample = invoices[0];
  const blocks = invoices.map((i) => waffleKind(i.status));
  const count = (k: WaffleKind) => blocks.filter((b) => b === k).length;

  return (
    <main className="mx-auto max-w-5xl space-y-10 p-8">
      <header>
        <Eyebrow>Dev gallery · fixtures from the generator's dev split</Eyebrow>
        <h1 className="text-[25px] font-medium tracking-[-0.025em] text-ink">Components</h1>
      </header>

      <Section title="Buttons and keycaps">
        <Button variant="cta" size="lg" keyHint={<Keycap>R</Keycap>}>
          Start Live Reconciliation
        </Button>
        <Button>Export</Button>
        <Button variant="ghost">Clear</Button>
        <Button variant="muted" disabled>
          Drop or load a batch to run
        </Button>
        <Button variant="danger" size="lg">
          Reject as duplicate
        </Button>
        <Button variant="cta" disabled>
          Disabled
        </Button>
        <Button icon={<Search aria-hidden="true" className="size-4" />}>Search</Button>
        <HoldToConfirmButton onConfirm={() => setHeld((n) => n + 1)} aria-keyshortcuts="A">
          Hold to approve <Keycap>A</Keycap>
        </HoldToConfirmButton>
        <span aria-live="polite" className="self-center text-[13px] text-ink-secondary">
          Confirmed {held}×
        </span>
      </Section>

      <Section title="Pills and chips">
        <StatusPill tone="proven">Proven</StatusPill>
        <StatusPill tone="variance">Needs your call</StatusPill>
        <StatusPill tone="action">Concord suggests</StatusPill>
        <StatusPill tone="blocked">Blocked: GSTIN invalid</StatusPill>
        <StatusPill tone="neutral">On hold</StatusPill>
        <CitationChip>/PO-7731</CitationChip>
        <CitationChip onClick={() => toast('Jump to evidence', 'info')}>
          /{sample?.invoiceNumber}
        </CitationChip>
        <Eyebrow>Eyebrow label</Eyebrow>
      </Section>

      <Section title="Cards">
        <Card className="w-72 p-5">
          <Metric label="Invoices in" value={invoices.length} hint="dev split sample" size="hero" />
        </Card>
        <TrayCard className="w-72 p-5 text-[13.5px] text-ink-secondary">
          Tray surface (PDF viewer, drop zone)
        </TrayCard>
        <DecisionHaloCard className="w-72 p-5 text-[14px] text-ink">
          Decision halo card: the one call to make.
        </DecisionHaloCard>
      </Section>

      <Section title="Selection">
        <SegmentedControl
          label="Queue filter"
          value={seg}
          onChange={setSeg}
          segments={[
            {
              value: 'needs',
              label: 'Needs you',
              count: blocks.filter((b) => b === 'issue').length,
            },
            { value: 'rules', label: 'Approved by rules', count: count('approved') },
            { value: 'all', label: 'All', count: blocks.length },
          ]}
        />
        <fieldset className="flex w-[34rem] gap-3 border-0 p-0">
          <legend className="sr-only">Resolution</legend>
          <RadioCard
            name="res"
            value="credit"
            checked={choice === 'credit'}
            onChange={setChoice}
            title="Request credit note"
            suggested
          >
            {formatInr(pv ? pv.invoicePricePaise - pv.poPricePaise : 0)} per unit over the PO
          </RadioCard>
          <RadioCard
            name="res"
            value="approve"
            checked={choice === 'approve'}
            onChange={setChoice}
            title="Approve as billed"
          >
            {formatInr(price?.amountAtRiskPaise ?? 0)} at risk
          </RadioCard>
        </fieldset>
      </Section>

      <Section title="Overlays and feedback">
        <Button onClick={() => setModal(true)}>Open modal</Button>
        <Button onClick={() => setDrawer(true)}>Open drawer</Button>
        <Popover
          label="Sort"
          trigger={({ props }) => <Button {...props}>Sort: amount at risk</Button>}
        >
          <ul className="list-none p-1 text-[13.5px]">
            <li>
              <button
                type="button"
                className="w-full rounded-[10px] px-3 py-2 text-left hover:bg-surface-subtle"
              >
                Amount at risk
              </button>
            </li>
            <li>
              <button
                type="button"
                className="w-full rounded-[10px] px-3 py-2 text-left hover:bg-surface-subtle"
              >
                Invoice date
              </button>
            </li>
          </ul>
        </Popover>
        <Button onClick={() => toast('Invoice approved', 'success')}>Toast: success</Button>
        <Button onClick={() => toast('Another reviewer already acted on this invoice', 'error')}>
          Toast: error
        </Button>
        <Modal
          open={modal}
          onClose={() => setModal(false)}
          title="Approve as billed?"
          description="This clears the open exception."
        >
          <div className="flex justify-end gap-2 p-6">
            <Button onClick={() => setModal(false)}>Cancel</Button>
            <Button variant="cta" onClick={() => setModal(false)}>
              Approve
            </Button>
          </div>
        </Modal>
        <Drawer
          open={drawer}
          onClose={() => setDrawer(false)}
          title="Ask Concord"
          description="Read-only ledger questions"
        >
          <div className="p-6 text-[13.5px] text-ink-secondary">Ledger answers appear here.</div>
        </Drawer>
      </Section>

      <Section title="Loading and empty">
        <div aria-busy="true" className="w-72 space-y-2 rounded-card bg-surface p-5 shadow-card">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-4 w-52" />
        </div>
        <Card className="w-96">
          <EmptyState
            icon={Inbox}
            title="Nothing needs you"
            action={<Button size="sm">Load sample batch</Button>}
          >
            Every invoice in this batch was approved by rules.
          </EmptyState>
        </Card>
      </Section>

      <Section title="Metrics, waffle, bars">
        <Card className="w-full p-6">
          <KpiStrip
            items={[
              { label: 'Invoices', value: invoices.length },
              { label: 'Needs you', value: count('issue') },
              { label: 'Approved by rules', value: count('approved') },
              { label: 'Total', value: formatInr(invoices.reduce((s, i) => s + i.totalPaise, 0)) },
            ]}
          />
          <div className="mt-5 space-y-3">
            <WaffleBar blocks={blocks} label="Batch" />
            <WaffleLegend
              items={[
                { kind: 'approved', label: 'Approved by rules', count: count('approved') },
                { kind: 'held', label: 'Ready, one click', count: count('held') },
                { kind: 'pending', label: 'On hold', count: count('pending') },
                { kind: 'issue', label: 'Exceptions', count: count('issue') },
              ]}
            />
          </div>
        </Card>
        <Card className="space-y-3 p-5">
          <div>
            <ConfidenceBar label="Extraction confidence" value={0.941} gate={0.95} />
          </div>
          <div>
            <ConfidenceBar label="Extraction confidence" value={0.982} gate={0.95} />
          </div>
        </Card>
        <Card className="w-80 space-y-3 p-5">
          <SegmentedProgress
            label="Triage"
            segments={[
              { key: 'a', value: 6, tone: 'proven', name: 'proven' },
              { key: 'b', value: 1, tone: 'variance', name: 'needs call' },
              { key: 'c', value: 2, tone: 'pending', name: 'pending' },
            ]}
          />
          <ProvenStamp proven={6} total={7} />
        </Card>
        <Card className="w-96 p-5">
          <ProvenBarChart
            label="Recall by code"
            bars={[
              { key: 'a', label: 'Price', value: 0.96 },
              { key: 'b', label: 'Qty', value: 0.91 },
              { key: 'c', label: 'GST', value: 1 },
            ]}
          />
        </Card>
      </Section>

      <Section title="Evidence visuals">
        {pv && (
          <Card className="w-96 p-5">
            <HatchedStepChart poPaise={pv.poPricePaise} invoicePaise={pv.invoicePricePaise} />
          </Card>
        )}
        {dup?.original && (
          <Card className="w-[34rem]">
            <DiffTable
              caption="Duplicate comparison"
              mineLabel={dup.invoiceNumber ?? ''}
              theirsLabel={String(dup.original.invoiceNumber)}
              rows={[
                {
                  field: 'Invoice date',
                  mine: formatDate(dup.invoiceDate ?? ''),
                  theirs: formatDate(String(dup.original.invoiceDate)),
                  same: dup.invoiceDate === dup.original.invoiceDate,
                },
                {
                  field: 'Total',
                  mine: formatInr(dup.totalPaise),
                  theirs: formatInr(Number(dup.original.totalPaise)),
                  same: dup.totalPaise === dup.original.totalPaise,
                },
                {
                  field: 'Lines',
                  mine: dup.lines.length,
                  theirs: Number(dup.original.lineCount),
                  same: dup.lines.length === dup.original.lineCount,
                },
              ]}
            />
          </Card>
        )}
        <Card className="w-96 px-5">
          <ChecksList
            items={[
              { key: 'g', label: 'GSTIN check digit', ok: true, detail: sample?.vendorGstin },
              { key: 'm', label: 'Tax maths', ok: true },
              { key: 'p', label: 'Price within tolerance', ok: false, detail: 'line 1' },
            ]}
          />
        </Card>
        <Card className="w-full p-6">
          <ProportionalTimeline
            label="Duplicate timeline"
            points={[
              {
                key: 'a',
                at: 0.1,
                title: formatDate(
                  dup?.original?.invoiceDate ? String(dup.original.invoiceDate) : '2026-09-29',
                ),
                sub: 'first invoice',
                tone: 'proven',
              },
              {
                key: 'b',
                at: 0.8,
                title: formatDate(dup?.invoiceDate ?? '2026-10-07'),
                sub: 'billed again',
                tone: 'variance',
              },
            ]}
          />
        </Card>
      </Section>

      <Section title="Live trace rows">
        <Card className="w-full overflow-hidden">
          <ul aria-label="Pipeline trace" className="list-none divide-y divide-row-border p-0">
            <GanttRow
              title={invoices[0]?.vendorName ?? ''}
              sub={invoices[0]?.invoiceNumber}
              stages={['Parse', 'Extract', 'Ground', 'Validate', 'Match', 'Explain'].map((l) => ({
                key: l,
                label: l,
                state: 'done' as const,
              }))}
              action={
                <Button size="sm" icon={<Check aria-hidden="true" className="size-3.5" />}>
                  Inspect
                </Button>
              }
            />
            <GanttRow
              title={invoices[3]?.vendorName ?? ''}
              sub={invoices[3]?.invoiceNumber}
              stages={[
                { key: 'a', label: 'Parse', state: 'done' },
                { key: 'b', label: 'Extract', state: 'done' },
                { key: 'c', label: 'Ground', state: 'done' },
                { key: 'd', label: 'Validate', state: 'done' },
                { key: 'e', label: 'Match', state: 'paused' },
                { key: 'f', label: 'Explain', state: 'pending' },
              ]}
            />
            <GanttRow
              title="Running"
              stages={[
                { key: 'a', label: 'Parse', state: 'done' },
                { key: 'b', label: 'Extract', state: 'running' },
                { key: 'c', label: 'Ground', state: 'pending' },
              ]}
            />
          </ul>
        </Card>
      </Section>

      <Section title="Data table">
        <Card className="w-full overflow-hidden">
          <DataTable
            caption="Invoice queue"
            columns={columns}
            data={invoices}
            getRowId={(i) => i.id}
            selectedId={invoices[1]?.id}
          />
        </Card>
        <Card className="w-96">
          <EmptyState icon={Layers} title="No invoices yet">
            Upload a batch to see it here.
          </EmptyState>
        </Card>
      </Section>
    </main>
  );
}
