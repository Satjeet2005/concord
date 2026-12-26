import { z } from 'zod';

/**
 * What the exception agent returns, as a flat list: Gemini rejects nested and union schemas
 * (decision 0027), so a citation is one object with a `kind` and the keys that kind needs. The
 * server turns it into the core `AgentResultT` and a citation missing its keys fails verification.
 */
export const AgentCitationFlat = z.object({
  kind: z.enum(['field', 'clause', 'po_line', 'grn', 'invoice']),
  field: z.string().optional(),
  lineNo: z.number().int().optional(),
  clauseId: z.string().optional(),
  poNumber: z.string().optional(),
  grnNumber: z.string().optional(),
  invoiceId: z.string().optional(),
});
export type AgentCitationFlat = z.infer<typeof AgentCitationFlat>;

export const AgentModelOutput = z.object({
  perException: z.array(
    z.object({
      exceptionId: z.string(),
      summary: z.string().max(280),
      suggestedAction: z.enum(['approve', 'hold', 'reject', 'request_credit_note', 'fix_field']),
      citations: z.array(AgentCitationFlat),
    }),
  ),
});
export type AgentModelOutput = z.infer<typeof AgentModelOutput>;
