import { z } from 'zod';

/** `POST /v1/ask`. `batchId` limits every tool to one batch. */
export const AskBody = z.object({
  question: z.string().trim().min(1).max(500),
  batchId: z.string().min(1).max(80).optional(),
});
export type AskBody = z.infer<typeof AskBody>;

export const ASK_CITATION_KINDS = [
  'invoice',
  'document',
  'exception',
  'vendor',
  'batch',
  'result',
] as const;

/** What the model returns (flat, like the agent's output): the answer and where each figure came from. */
export const AskModelOutput = z.object({
  answer: z.string().max(700),
  citations: z
    .array(z.object({ resultId: z.string(), kind: z.enum(ASK_CITATION_KINDS), id: z.string() }))
    .max(20),
});
export type AskModelOutput = z.infer<typeof AskModelOutput>;

/** A citation as the client gets it: a link to the row or document it came from. */
export const AskLink = z.object({
  resultId: z.string(),
  kind: z.enum(ASK_CITATION_KINDS),
  id: z.string(),
  /** An API path that returns the row (invoice detail, document PDF), or null for a result with no page of its own. */
  href: z.string().nullable(),
});
export type AskLink = z.infer<typeof AskLink>;

/** The `data-citations` part of the answer stream, sent after the text. */
export const AskCitationsData = z.object({ verified: z.boolean(), links: z.array(AskLink) });
export type AskCitationsData = z.infer<typeof AskCitationsData>;
