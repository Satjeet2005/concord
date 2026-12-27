/**
 * Splits a policy or contract markdown file into retrieval chunks: one numbered clause (`### AP-4.2
 * Title`) per chunk, at most 400 estimated tokens at 3 characters per token (decision 0014). A clause
 * over budget is split into row groups that repeat the table header and keep the clause id; the chunk
 * id gets a part suffix (`CT-3.2#1`). Pure: no network, no model.
 */
export const MAX_CHUNK_TOKENS = 400;
export const CHARS_PER_TOKEN = 3;
export const MAX_CHUNK_CHARS = MAX_CHUNK_TOKENS * CHARS_PER_TOKEN;

export interface ChunkMeta {
  docType: 'policy' | 'contract';
  vendorId?: string;
  clauseId: string;
  title: string;
  validFrom?: string;
  validTo?: string;
  text: string;
}

export interface Chunk {
  /** `clauseId` or `clauseId#n`; contracts are prefixed with the vendor id so ids are unique. */
  id: string;
  meta: ChunkMeta;
}

export interface Chunker {
  chunk(markdown: string, opts: { docType: 'policy' | 'contract'; vendorId?: string }): Chunk[];
}

const CLAUSE = /^###\s+((?:AP|CT)-\d+\.\d+)\s+(.+?)\s*$/;
const isRow = (l: string) => l.trimStart().startsWith('|');

/** Pieces of one clause body, each within `budget` characters, table header repeated. */
function splitBody(head: string, body: string[], budget: number): string[] {
  const whole = `${head}\n\n${body.join('\n').trim()}`;
  if (whole.length <= budget) return [whole];
  const firstRow = body.findIndex(isRow);
  const prose = firstRow === -1 ? body : body.slice(0, firstRow);
  const table = firstRow === -1 ? [] : body.slice(firstRow).filter((l) => l.trim() !== '');
  const tableHead = table.slice(0, 2);
  const rows = table.slice(2);
  const prefix = `${head}\n\n${prose.join('\n').trim()}`.trimEnd();
  if (rows.length === 0) {
    // Prose only: group paragraphs.
    const paras = body
      .join('\n')
      .split(/\n{2,}/)
      .filter((p) => p.trim() !== '');
    const out: string[] = [];
    let cur = head;
    for (const p of paras) {
      if (cur !== head && cur.length + p.length + 2 > budget) {
        out.push(cur);
        cur = head;
      }
      cur += `\n\n${p}`;
    }
    out.push(cur);
    return out;
  }
  const out: string[] = [];
  let cur: string[] = [];
  const render = (r: string[]) => `${prefix}\n\n${[...tableHead, ...r].join('\n')}`;
  for (const row of rows) {
    if (cur.length > 0 && render([...cur, row]).length > budget) {
      out.push(render(cur));
      cur = [];
    }
    cur.push(row);
  }
  if (cur.length > 0) out.push(render(cur));
  return out;
}

export function chunkMarkdown(
  markdown: string,
  opts: { docType: 'policy' | 'contract'; vendorId?: string },
): Chunk[] {
  const lines = markdown.split('\n');
  const validFrom = /^- Valid from:\s*(\S+)/m.exec(markdown)?.[1];
  const validTo = /^- Valid to:\s*(\S+)/m.exec(markdown)?.[1];
  const out: Chunk[] = [];
  let cur: { id: string; title: string; body: string[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const head = `${cur.id} ${cur.title}`;
    const parts = splitBody(head, cur.body, MAX_CHUNK_CHARS);
    parts.forEach((text, i) => {
      const suffix = parts.length > 1 ? `#${i + 1}` : '';
      const base = opts.vendorId ? `${opts.vendorId}:${cur?.id}` : (cur?.id ?? '');
      out.push({
        id: `${base}${suffix}`,
        meta: {
          docType: opts.docType,
          ...(opts.vendorId ? { vendorId: opts.vendorId } : {}),
          clauseId: cur?.id ?? '',
          title: cur?.title ?? '',
          ...(validFrom ? { validFrom } : {}),
          ...(validTo ? { validTo } : {}),
          text,
        },
      });
    });
    cur = null;
  };
  for (const line of lines) {
    const m = CLAUSE.exec(line);
    if (m?.[1] && m[2]) {
      flush();
      cur = { id: m[1], title: m[2], body: [] };
    } else if (/^#{1,2}\s/.test(line)) {
      flush();
    } else if (cur) {
      cur.body.push(line);
    }
  }
  flush();
  return out;
}

export const handChunker: Chunker = { chunk: chunkMarkdown };
