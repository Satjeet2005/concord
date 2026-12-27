import { MAX_BLOB_BYTES } from '@concord/contracts';
import { FileText, FolderUp, RotateCw, Sparkles, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Eyebrow } from '../../components/ui/Eyebrow';
import { StatusPill } from '../../components/ui/StatusPill';
import { setCurrentBatchId } from '../../lib/batch';
import { cn } from '../../lib/cn';
import { ApiError } from '../../lib/http';
import { useSession } from '../../lib/session';
import { type UploadItem, useUploads } from './useUploads';

const kb = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)} MB` : `${Math.ceil(n / 1000)} KB`;

function Row({
  it,
  onRetry,
  onRemove,
}: {
  it: UploadItem;
  onRetry: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex items-center gap-3 px-6 py-3">
      <FileText aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] text-ink">{it.file.name}</p>
        <p className="text-[12px] text-ink-muted tabular-nums">
          {kb(it.file.size)}
          {it.deduped && ' · already in this batch'}
        </p>
        {it.status === 'failed' && (
          <p role="alert" className="text-[12.5px] text-blocked-ink">
            {it.error}
          </p>
        )}
      </div>
      {(it.status === 'uploading' || it.status === 'queued') && (
        <div className="flex items-center gap-2">
          <progress
            value={Math.round(it.progress * 100)}
            max={100}
            aria-label={`Uploading ${it.file.name}`}
            className="h-1.5 w-32 overflow-hidden rounded-full [&::-moz-progress-bar]:bg-action-cta [&::-webkit-progress-bar]:bg-track [&::-webkit-progress-value]:bg-action-cta"
          />
          <span className="w-9 text-right text-[12px] tabular-nums text-ink-secondary">
            {it.status === 'queued' ? '…' : `${Math.round(it.progress * 100)}%`}
          </span>
        </div>
      )}
      {it.status === 'done' && <StatusPill tone="proven">Uploaded</StatusPill>}
      {it.status === 'failed' &&
        it.code !== 'PAYLOAD_TOO_LARGE' &&
        it.code !== 'VALIDATION_FAILED' && (
          <Button size="sm" onClick={onRetry} aria-label={`Retry ${it.file.name}`}>
            <RotateCw aria-hidden="true" className="size-3.5" /> Retry
          </Button>
        )}
      {it.status !== 'uploading' && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${it.file.name}`}
          className="rounded-full p-1.5 text-ink-muted hover:bg-tray"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </li>
  );
}

export function DropPage() {
  const { endpoints, reportError } = useSession();
  const navigate = useNavigate();
  const up = useUploads();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [limit, setLimit] = useState<string | null>(null);

  async function start() {
    if (!up.batchId) return;
    setStarting(true);
    try {
      await endpoints.startBatch(up.batchId);
      setCurrentBatchId(up.batchId);
      navigate('/live');
    } catch (e) {
      reportError(e);
    } finally {
      setStarting(false);
    }
  }

  async function sample() {
    setSampling(true);
    setLimit(null);
    try {
      const r = await endpoints.sampleBatch();
      setCurrentBatchId(r.batchId);
      navigate('/live');
    } catch (e) {
      // 429 is the per-IP limit or the daily cap; the server's sentence says which.
      if (e instanceof ApiError && e.code === 'RATE_LIMITED') setLimit(e.message);
      else reportError(e);
    } finally {
      setSampling(false);
    }
  }

  return (
    <div className="mx-auto max-w-[900px] space-y-4">
      <Card className="p-8 text-center">
        <Eyebrow>Ingest · three-way match pipeline</Eyebrow>
        <h2 className="mt-2 text-[30px] font-medium tracking-[-0.025em] text-ink">
          Drop Indian AP PDFs
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-[14px] text-ink-secondary">
          Concord reads every PDF, checks GSTIN and tax, matches invoices to purchase orders and
          receipts, and sends only the exceptions to a person.
        </p>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the buttons inside are the keyboard route; the drop target is a pointer extra */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            up.add([...e.dataTransfer.files]);
          }}
          className={cn(
            'mt-6 rounded-[20px] border border-dashed px-6 py-10 transition-colors duration-[120ms]',
            over ? 'border-action-cta bg-action-wash' : 'border-card-border bg-tray',
          )}
        >
          <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-[16px] bg-surface text-ink-secondary shadow-card">
            <FolderUp aria-hidden="true" className="size-5" strokeWidth={1.5} />
          </span>
          <p className="text-[14.5px] font-medium text-ink">Drag PDFs here, or pick them</p>
          <p className="mt-1 text-[12.5px] text-ink-muted">
            Purchase orders, goods receipts and tax invoices · up to {kb(MAX_BLOB_BYTES)} each · 50
            files a batch
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="cta"
              size="lg"
              disabled={sampling}
              onClick={() => void sample()}
              icon={<Sparkles aria-hidden="true" className="size-4" />}
            >
              {sampling ? 'Loading the sample…' : 'Load sample batch'}
            </Button>
            <Button size="lg" onClick={() => input.current?.click()}>
              Browse PDFs
            </Button>
            <input
              ref={input}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              aria-label="Choose PDF files"
              onChange={(e) => {
                up.add([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </div>
          {limit && (
            <p role="alert" className="mt-4 text-[13px] text-variance-ink">
              {limit}
            </p>
          )}
        </div>
      </Card>

      {up.items.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-row-border px-6 py-4">
            <h3 className="text-[15px] font-medium text-ink">
              {up.uploaded} of {up.items.length} uploaded
            </h3>
            <Button
              variant="cta"
              disabled={up.uploaded === 0 || up.busy || starting}
              onClick={() => void start()}
            >
              {starting ? 'Starting…' : 'Start run'}
            </Button>
          </div>
          <ul className="list-none divide-y divide-row-border p-0">
            {up.items.map((it) => (
              <Row
                key={it.id}
                it={it}
                onRetry={() => up.retry(it.id)}
                onRemove={() => up.remove(it.id)}
              />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
