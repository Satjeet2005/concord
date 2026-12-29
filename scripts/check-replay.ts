/**
 * Deploy gate: every sample invoice must have a recorded extraction for the current prompt and model
 * (decision 0043). Exits 1 when the export is empty or anything is missing, so a deploy cannot claim
 * "recorded model responses" without them.
 *
 *   pnpm tsx scripts/check-replay.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import models from '../apps/api/config/models.default.json' with { type: 'json' };
import { PROMPT_EXTRACT } from '../apps/api/src/extract/extract-invoice.ts';
import { missingRecordings, type SampleDoc } from '../apps/api/src/llm/replay-coverage.ts';
import { promptVersion } from '../apps/api/src/prompts/index.ts';

const dir = join(import.meta.dirname, '../apps/api/config/replay');
const samples: SampleDoc[] = JSON.parse(readFileSync(join(dir, 'samples.json'), 'utf8'));
const recordings: Record<string, unknown> = JSON.parse(
  readFileSync(join(dir, 'recordings.json'), 'utf8'),
);
if (samples.length === 0) {
  console.error(
    'apps/api/config/replay/samples.json is empty: run scripts/export-replay.ts first.',
  );
  process.exit(1);
}
const missing = missingRecordings(samples, recordings, {
  extractPrompt: promptVersion(PROMPT_EXTRACT),
  extractModel: models.purposes.extract[0] as string,
});
if (missing.length) {
  console.error(`${missing.length} sample documents without a recording:\n${missing.join('\n')}`);
  process.exit(1);
}
console.log(
  `replay recordings cover all ${samples.length} sample invoices (${Object.keys(recordings).length} recordings)`,
);
