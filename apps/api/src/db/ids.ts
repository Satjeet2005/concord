/**
 * Deterministic ids: a prefix plus 26 Crockford base32 characters from a SHA-256 hash.
 *
 * Same algorithm as `det_id` in datagen/src/datagen/ids.py, so both languages give the same id for
 * the same parts (a test pins four shared vectors). Every pipeline write is an upsert on one of
 * these ids, so a retried Workflow step rewrites the same row instead of adding another.
 */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export async function detId(prefix: string, ...parts: Array<string | number>): Promise<string> {
  const data = new TextEncoder().encode(parts.join('|'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  let n = 0n;
  for (let i = 0; i < 16; i++) n = (n << 8n) | BigInt(digest[i] ?? 0);
  let out = '';
  for (let i = 0; i < 26; i++) {
    out = CROCKFORD[Number(n & 31n)] + out;
    n >>= 5n;
  }
  return `${prefix}_${out}`;
}

// One id function per pipeline table. Callers never build these strings by hand.
export const invoiceId = (docId: string) => detId('inv', docId);
export const invoiceLineId = (invoice: string, lineNo: number) => detId('invl', invoice, lineNo);
export const fieldExtractionId = (
  invoice: string,
  lineNo: number,
  field: string,
  promptVersion: string,
) => detId('fe', invoice, lineNo, field, promptVersion);
export const lineMatchId = (invoiceLine: string) => detId('lm', invoiceLine);
export const exceptionId = (invoice: string, code: string, subject: string) =>
  detId('exc', invoice, code, subject);
/** `stepKey` is the Workflow step name, for example `extract:doc_123`. */
export const llmCallId = (stepKey: string, attempt: number) => detId('llm', stepKey, attempt);
