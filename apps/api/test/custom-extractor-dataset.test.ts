import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CustomExtractor } from '../src/parse/custom-extractor';
import { UnpdfExtractor } from '../src/parse/unpdf-extractor';
import { compareSpans } from './helpers/same-spans';

/**
 * T-16b Done-when: on every page of every generated PDF (dev and test splits, invoices, POs and
 * GRNs), the custom extractor returns spans equal to unpdf's: same text, boxes within 1 pt. unpdf
 * stays here as the Node-side reference. It reads the PDF bytes only, no labels, so it is not
 * tuning on the test split. The PDFs are not in git (`uv run datagen --seed 42`), so it skips when
 * they are absent; CI's datagen-full job sets REQUIRE_DEV_PDFS=1, which makes absence a failure.
 */
const root = process.env.DEV_SPLIT_DIR
  ? join(process.env.DEV_SPLIT_DIR, '..')
  : join(import.meta.dirname, '../../../datagen/out');
const splits = ['dev', 'test'].filter((s) => existsSync(join(root, s, 'docs')));
if (splits.length === 0 && process.env.REQUIRE_DEV_PDFS === '1')
  throw new Error(`REQUIRE_DEV_PDFS is set but no PDFs under ${root}`);

const pdfs = (split: string): string[] => {
  const base = join(root, split, 'docs');
  return readdirSync(base)
    .sort()
    .flatMap((c) =>
      readdirSync(join(base, c))
        .filter((f) => f.endsWith('.pdf'))
        .sort()
        .map((f) => join(base, c, f)),
    );
};

describe.skipIf(splits.length === 0)(
  'custom extractor against unpdf on every generated PDF',
  () => {
    for (const split of splits) {
      it(`${split}: every PDF is read by the custom extractor and its spans equal unpdf's`, async () => {
        const custom = new CustomExtractor();
        const reference = new UnpdfExtractor();
        const files = pdfs(split);
        const bad: string[] = [];
        for (const f of files) {
          const bytes = new Uint8Array(readFileSync(f));
          let mine: Awaited<ReturnType<CustomExtractor['extract']>>;
          try {
            mine = await custom.extract(bytes.slice());
          } catch (e) {
            bad.push(`${f}: refused (${e instanceof Error ? e.message : e})`);
            continue;
          }
          const diffs = compareSpans(mine, await reference.extract(bytes.slice()));
          if (diffs.length) bad.push(`${f}: ${JSON.stringify(diffs[0])}`);
        }
        expect(bad).toEqual([]);
        expect(files.length).toBeGreaterThan(split === 'dev' ? 400 : 100);
      }, 600_000);
    }
  },
);
