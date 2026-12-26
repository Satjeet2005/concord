import type { RawPage } from '@concord/core';
import { type PdfTextExtractor, UnsupportedPdfError } from './extractor';

/**
 * T-16b chain (decision 0024): the custom extractor first; only on UNSUPPORTED_PDF does the file go
 * to the fallback (unpdf). Any other error from the first extractor is not a reason to try again.
 * Each document's log line names the extractor that served it.
 */
export class ChainExtractor implements PdfTextExtractor {
  readonly name: string;

  constructor(
    private readonly first: PdfTextExtractor,
    private readonly fallback: PdfTextExtractor,
    private readonly log: (line: string) => void = (l) => console.log(l),
  ) {
    this.name = `${first.name}>${fallback.name}`;
  }

  async extract(bytes: Uint8Array): Promise<RawPage[]> {
    return (await this.extractNamed(bytes)).pages;
  }

  async extractNamed(bytes: Uint8Array): Promise<{ pages: RawPage[]; extractor: string }> {
    try {
      return { pages: await this.first.extract(bytes), extractor: this.first.name };
    } catch (e) {
      if (!(e instanceof UnsupportedPdfError)) {
        if (e instanceof Error) Object.assign(e, { servedBy: this.first.name });
        throw e;
      }
      this.log(
        `parse: ${this.first.name} UNSUPPORTED_PDF (${e.why}); falling back to ${this.fallback.name}`,
      );
    }
    try {
      return { pages: await this.fallback.extract(bytes), extractor: this.fallback.name };
    } catch (e) {
      // The caller logs which extractor the file ended on, also when that one failed.
      if (e instanceof Error) Object.assign(e, { servedBy: this.fallback.name });
      throw e;
    }
  }
}
