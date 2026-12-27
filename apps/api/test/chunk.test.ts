import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chunkMarkdown, MAX_CHUNK_CHARS } from '../src/rag/chunk';

const policy = readFileSync(join(__dirname, '../config/policy/ap_policy.md'), 'utf8');
const dir = join(__dirname, '../../../datagen/out/dev/contracts');
const contracts = (() => {
  try {
    return readdirSync(dir).map((f) => ({ f, md: readFileSync(join(dir, f), 'utf8') }));
  } catch {
    return [];
  }
})();

describe('chunkMarkdown', () => {
  it('makes one chunk per policy clause with the clause id', () => {
    const c = chunkMarkdown(policy, { docType: 'policy' });
    expect(c).toHaveLength(22);
    expect(c[0]?.id).toBe('AP-1.1');
    expect(c.find((x) => x.id === 'AP-4.2')?.meta.text).toContain('Price tolerance');
    expect(c.every((x) => x.meta.docType === 'policy' && x.meta.vendorId === undefined)).toBe(true);
  });

  it('no chunk exceeds the budget (policy and every dev contract)', () => {
    const all = [
      ...chunkMarkdown(policy, { docType: 'policy' }),
      ...contracts.flatMap((k) =>
        chunkMarkdown(k.md, { docType: 'contract', vendorId: k.f.replace('.md', '') }),
      ),
    ];
    for (const c of all) expect(c.meta.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
  });

  it('splits an over-budget table into parts that repeat the header and keep the clause id', () => {
    const rows = Array.from(
      { length: 40 },
      (_, i) => `| SKU-${i} | Item number ${i} | PCS | 1 | ${i}.00 |`,
    );
    const md = `### CT-3.1 Rate card\n\nValid.\n\n| SKU | Description | Unit | Pack | Price |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`;
    const c = chunkMarkdown(md, { docType: 'contract', vendorId: 'ven_X' });
    expect(c.length).toBeGreaterThan(1);
    expect(c.map((x) => x.id)).toEqual(c.map((_, i) => `ven_X:CT-3.1#${i + 1}`));
    for (const x of c) {
      expect(x.meta.clauseId).toBe('CT-3.1');
      expect(x.meta.text).toContain('| SKU | Description | Unit | Pack | Price |');
      expect(x.meta.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
    }
    const joined = c.map((x) => x.meta.text).join('\n');
    for (let i = 0; i < 40; i++) expect(joined).toContain(`| SKU-${i} |`);
  });

  it('carries contract validity and vendor id', () => {
    const k = contracts[0];
    if (!k) return;
    const c = chunkMarkdown(k.md, { docType: 'contract', vendorId: 'v1' });
    expect(c[0]?.meta.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(c[0]?.meta.vendorId).toBe('v1');
  });

  it('splits prose-only clauses that are over budget by paragraph', () => {
    const para = 'x'.repeat(500);
    const md = `### AP-9.9 Long\n\n${para}\n\n${para}\n\n${para}\n`;
    const c = chunkMarkdown(md, { docType: 'policy' });
    expect(c.length).toBeGreaterThan(1);
    for (const x of c) expect(x.meta.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
  });
});
