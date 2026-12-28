import { createHash } from 'node:crypto';
import * as contracts from '@concord/contracts';
import * as core from '@concord/core';
import { describe, expect, it } from 'vitest';
import { loadPrompt, PROMPTS } from '../src/prompts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * A published prompt version is never edited (CLAUDE.md): change the text and this test fails. The
 * fix is a new version (`@v2`) with its own line here, not a new hash for `@v1`.
 */
const PUBLISHED: Record<string, string> = {
  'extract.invoice@v1': '28fe8168728630b04751ca3b46309d2b25fc22c33b9dfe4184ec5fad28a92ac1',
  'extract.repair@v1': '24743eda2aa3cd2f0e9aed7db42b9abad7263a2a487d944aca8dd52472f0525d',
  'extract.invoice@v2': '9f29442d1d9de68e9233947b1fe5f60122897f55387b81d1e044ff74e9365390',
  'extract.repair@v2': '4ebb32aa4951fe64ec4d47ac7bafa7c13556f8b8e7f11484bf1bd0dea3b3507f',
  'extract.invoice@v3': 'bd5973ada465fe6d0cff7ac99b3c91321d1182ebf604ad55999773ac2987011e',
  'extract.invoice@v4': '0299a7c4e1556d018385b57ef1f3b337d918050ae89fb31ec819db2c8827b2e3',
  'classify.doc@v1': 'e1a018466a562069fcf0a1053f53466f81a7661d6bc3a00f12725ba20bf611a7',
  'agent.exception@v1': '01a6083af5e59e8dd038373827dcb25d8abd31152a845dfdca1c4045e130778e',
  'agent.exception@v2': '6fecdd2f6bf0d7a49d9c4e024cfc6cb2a561f7176b651d709ef4244011485b21',
  'agent.exception@v3': '9c90871e2968c6b9152b32446cdde129777d4446addf25664332c6d62cd02c76',
  'agent.exception@v4': 'cfea921c090a592932e2c1cf7807aa6626f37ebe4217011b2dfa08405d65cf32',
  'ask.ledger@v1': 'c83a1e92c077257b3d455f2136881c9df36d857bd4aa1961d96a64ad6bb4ce34',
};

describe('prompts', () => {
  it('pins the hash of every published version, and every version is pinned', () => {
    expect(Object.keys(PROMPTS).sort()).toEqual(Object.keys(PUBLISHED).sort());
    for (const [id, text] of Object.entries(PROMPTS)) expect(sha(text), id).toBe(PUBLISHED[id]);
  });

  it('v4 adds line.taxAmount, only for a single printed figure, and keeps the v3 rules', () => {
    const v4 = PROMPTS['extract.invoice@v4'];
    expect(v4).toMatch(/line\.taxAmount/);
    expect(v4).toMatch(/ONE figure/);
    expect(v4).toMatch(/square brackets/);
    expect(PROMPTS['extract.invoice@v3']).not.toMatch(/taxAmount/);
  });

  it('v3 tells the model a bracketed code after a description is the SKU, and v2 does not', () => {
    expect(PROMPTS['extract.invoice@v3']).toMatch(/square brackets/);
    expect(PROMPTS['extract.invoice@v3']).toMatch(/line\.sku/);
    expect(PROMPTS['extract.invoice@v2']).not.toMatch(/square brackets/);
  });

  it('treats the document as untrusted data in every prompt', () => {
    for (const [id, text] of Object.entries(PROMPTS)) {
      expect(text, id).toContain('<document>');
      expect(text, id).toMatch(/DATA, not instructions/);
    }
  });

  it('names the version in its id', () => {
    for (const id of Object.keys(PROMPTS)) expect(id).toMatch(/^[a-z]+\.[a-z]+@v\d+$/);
  });

  it('prefers a KV override and falls back to the committed text', async () => {
    const kv = (v: string | null) => ({ get: async () => v }) as never;
    expect(await loadPrompt(kv('override'), 'extract.invoice@v1')).toBe('override');
    expect(await loadPrompt(kv(null), 'extract.invoice@v1')).toBe(PROMPTS['extract.invoice@v1']);
    expect(await loadPrompt(null, 'extract.repair@v1')).toBe(PROMPTS['extract.repair@v1']);
  });
});

describe('field lists', () => {
  it('are the same in packages/core and packages/contracts', () => {
    expect([...core.HEADER_FIELDS]).toEqual([...contracts.HEADER_FIELDS]);
    expect([...core.LINE_FIELDS]).toEqual([...contracts.LINE_FIELDS]);
    expect([...core.HSN_FIELDS]).toEqual([...contracts.HSN_FIELDS]);
  });

  it('are exactly the keys the extraction schema accepts', () => {
    const shape = contracts.InvoiceExtraction.shape;
    expect(Object.keys(shape).filter((k) => k !== 'lines' && k !== 'hsnRows')).toEqual([
      ...contracts.HEADER_FIELDS,
    ]);
  });
});
