import type { RawPage, RawTextItem } from '@concord/core';
import { getDocumentProxy } from 'unpdf';
import { PdfReadError, type PdfTextExtractor } from './extractor';

/**
 * The reference extractor: unpdf's serverless build of pdf.js. Measured on staging at 17 to 221 ms
 * of CPU per document (cold median about 90 ms) against the documented 10 ms free-plan limit,
 * which is not enforced today (finding F1, decision 0024).
 */
export class UnpdfExtractor implements PdfTextExtractor {
  readonly name = 'unpdf';

  async extract(bytes: Uint8Array): Promise<RawPage[]> {
    let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
    try {
      // pdf.js takes ownership of the buffer it is given, so it gets a copy.
      pdf = await getDocumentProxy(bytes.slice());
    } catch (e) {
      throw new PdfReadError(e instanceof Error ? e.name : 'unknown error');
    }
    try {
      const pages: RawPage[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const view = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items: RawTextItem[] = [];
        for (const it of content.items) {
          if ('str' in it) {
            items.push({
              str: it.str,
              transform: it.transform,
              width: it.width,
              height: it.height,
            });
          }
        }
        pages.push({ width: view.width, height: view.height, items });
      }
      return pages;
    } catch (e) {
      throw new PdfReadError(e instanceof Error ? e.name : 'unknown error');
    }
  }
}
