import { type AskLink, AskModelOutput } from '@concord/contracts';
import { type AskAnswerT, type AskResult, verifyAsk } from '@concord/core';
import { callLlm } from '../llm';
import type { PipelineDeps } from '../pipeline/types';
import { PROMPTS, promptVersion } from '../prompts';
import { askTools } from './tools';

export const PROMPT_ASK = 'ask.ledger@v1' as const;
export const ASK_MAX_STEPS = 5;
export const ASK_TIMEOUT_MS = 40_000;

export interface AskOutcome {
  answer: string;
  verified: boolean;
  links: AskLink[];
  attempts: number;
}

export const UNVERIFIED_ANSWER =
  'I could not verify an answer to that from the ledger, so I will not state figures. Try a narrower question: a vendor, a status or a date range.';

/** Where a cited row lives in the API; a result id has no page of its own. */
export function hrefFor(kind: string, id: string): string | null {
  if (kind === 'invoice') return `/v1/invoices/${id}`;
  if (kind === 'document') return `/v1/documents/${id}/pdf`;
  if (kind === 'batch') return `/v1/batches/${id}`;
  return null;
}

const shape = (a: AskModelOutput): AskAnswerT => ({ answer: a.answer, citations: a.citations });

/**
 * Ask Concord (US-09): the model calls read-only tools, writes an answer with citations, and code
 * checks every figure against the tool results it cites (`verifyAsk`). One retry with the failed
 * checks appended; if it still fails the answer is withheld, never shown unchecked.
 */
export async function answerQuestion(
  deps: Pick<PipelineDeps, 'db' | 'llm'>,
  q: { question: string; batchId?: string; stepKey: string },
): Promise<AskOutcome> {
  let errors: string[] = [];
  const all: AskResult[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { tools, results } = askTools(deps.db, q.batchId ? { batchId: q.batchId } : {});
    try {
      const res = await callLlm(deps.llm, {
        purpose: 'ask',
        promptVersion: promptVersion(PROMPT_ASK),
        system: PROMPTS[PROMPT_ASK],
        prompt: [
          '<question>',
          q.question,
          '</question>',
          ...(errors.length
            ? [
                '',
                'Your previous answer failed these checks. Fix them and answer again:',
                ...errors.map((e) => `- ${e}`),
              ]
            : []),
        ].join('\n'),
        schema: AskModelOutput,
        stepKey: `${q.stepKey}:${attempt}`,
        tools,
        maxSteps: ASK_MAX_STEPS,
        maxOutputTokens: 900,
        outputMode: 'json',
        abortSignal: AbortSignal.timeout(ASK_TIMEOUT_MS),
      });
      all.push(...results);
      errors = verifyAsk(shape(res.output), results);
      if (errors.length === 0) {
        return {
          answer: res.output.answer,
          verified: true,
          attempts: attempt,
          links: res.output.citations.map((c) => ({ ...c, href: hrefFor(c.kind, c.id) })),
        };
      }
    } catch (e) {
      // A reply that is not valid JSON is a failed attempt; anything else (quota, network) is the caller's.
      if (!(e instanceof Error && e.name === 'ModelOutputError')) throw e;
      errors = [e.message];
    }
  }
  console.log(JSON.stringify({ ev: 'ask_unverified', errors: errors.slice(0, 4) }));
  return { answer: UNVERIFIED_ANSWER, verified: false, links: [], attempts: 2 };
}
