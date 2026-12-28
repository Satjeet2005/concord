import { describe, expect, it } from 'vitest';
import models from '../config/models.default.json';
import recordings from '../config/replay/recordings.json';
import samples from '../config/replay/samples.json';
import { PROMPT_EXTRACT } from '../src/extract/extract-invoice';
import { missingRecordings } from '../src/llm/replay-coverage';
import { promptVersion } from '../src/prompts';

const current = {
  extractPrompt: promptVersion(PROMPT_EXTRACT),
  extractModel: models.purposes.extract[0] as string,
};

describe('replay recordings for the sample documents', () => {
  it('finds what is missing', () => {
    const doc = { sha256: 'a'.repeat(64), file: 'c_1/invoice_1.pdf' };
    expect(missingRecordings([doc], {}, current)).toHaveLength(1);
    const key = `${doc.sha256}|${current.extractPrompt}|${current.extractModel}|extract`;
    expect(missingRecordings([doc], { [key]: {} }, current)).toEqual([]);
    // A recording for an older prompt version does not count.
    const old = `${doc.sha256}|extract.invoice@v0|${current.extractModel}|extract`;
    expect(missingRecordings([doc], { [old]: {} }, current)).toHaveLength(1);
  });

  // Strict once the recordings are exported (`pnpm tsx scripts/export-replay.ts`): every sample
  // invoice must have an extraction for the current prompt and model. `pnpm tsx
  // scripts/check-replay.ts` is the same check without the leniency for an empty export, and gates
  // the staging deploy.
  it('every exported sample invoice has recordings for the current versions', () => {
    expect(
      missingRecordings(samples as never, recordings as Record<string, unknown>, current),
    ).toEqual([]);
  });
});
