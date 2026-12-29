import { replayKey } from './replay';

/** A sample invoice document: the sha256 of its PDF. */
export interface SampleDoc {
  sha256: string;
  file: string;
}

/**
 * The recordings a sample batch needs to run with no provider request: an extraction for every
 * sample invoice, under the current extraction prompt and the model first in the extract chain.
 * (Repairs, classification and the agent are recorded when they happen; a missing one falls back to
 * a live call and a warning, so only the extraction is required here.) Returns what is missing.
 */
export function missingRecordings(
  samples: readonly SampleDoc[],
  recordings: Readonly<Record<string, unknown>>,
  current: { extractPrompt: string; extractModel: string },
): string[] {
  return samples
    .filter(
      (s) =>
        !(
          replayKey(s.sha256, current.extractPrompt, current.extractModel, 'extract') in recordings
        ),
    )
    .map(
      (s) =>
        `${s.file} (${s.sha256.slice(0, 12)}): no ${current.extractPrompt} extraction for ${current.extractModel}`,
    );
}
