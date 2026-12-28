/**
 * Says where the model output on this screen comes from: a sample batch or an uploaded one.
 * Driven by `Batch.source` from `GET /v1/batches/:id`.
 */
export function SourceLabel({ source }: { source: 'upload' | 'sample' | null }) {
  if (!source) return null;
  return (
    <span
      data-source={source}
      className="inline-flex items-center rounded-full bg-surface-subtle px-2.5 py-0.5 text-[11.5px] font-medium text-ink-secondary"
    >
      {source === 'sample' ? 'Sample batch · recorded model responses' : 'Live model'}
    </span>
  );
}
