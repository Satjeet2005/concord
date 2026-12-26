import type { RawPage } from '@concord/core';

/**
 * Reads the text items out of a PDF. Everything after this (spans, reading order, the text-layer
 * check) is pure code in `packages/core`, so the extractor is the only part that knows about PDF
 * internals. UnpdfExtractor is the reference; T-16b adds a custom one in front of it.
 */
export interface PdfTextExtractor {
  readonly name: string;
  /** One RawPage per page. Throws PdfReadError when the file cannot be read. */
  extract(bytes: Uint8Array): Promise<RawPage[]>;
  /** Like `extract`, and says which extractor served the file (a chain serves with one of several). */
  extractNamed?(bytes: Uint8Array): Promise<{ pages: RawPage[]; extractor: string }>;
}

/**
 * The custom extractor cannot read this file with certainty (a construct it does not model, a font
 * it cannot map). It never returns partial or guessed text; the chain falls back to unpdf. Never
 * carries document text.
 */
export class UnsupportedPdfError extends Error {
  readonly code = 'UNSUPPORTED_PDF';
  constructor(readonly why: string) {
    super(why);
    this.name = 'UnsupportedPdfError';
  }
}

/** The file could not be read as a PDF (corrupt, encrypted, truncated). Never carries document text. */
export class PdfReadError extends Error {
  readonly code = 'PDF_UNREADABLE';
  constructor(message: string) {
    super(message);
    this.name = 'PdfReadError';
  }
}
