import { AskBody, type AskCitationsData } from '@concord/contracts';
import { createUIMessageStream, createUIMessageStreamResponse } from 'ai';
import { Hono } from 'hono';
import { answerQuestion } from '../ask/ask';
import { requireUserOrVisitor, type UserVars } from '../auth';
import type { Env } from '../env';
import { askIpLimit, takeVisitorAsk } from '../limits';
import { QuotaExhaustedError } from '../llm';
import { pipelineDeps } from '../pipeline/env-deps';
import type { PipelineDeps } from '../pipeline/types';
import { problem } from '../problem';

type Deps = Pick<PipelineDeps, 'db' | 'llm'>;
let depsFactory: (env: Env) => Promise<Deps> = (env) => pipelineDeps(env, () => {});
/** Tests swap in a mock model. */
export const setAskDeps = (fn: (env: Env) => Promise<Deps>): void => {
  depsFactory = fn;
};

/** Splits an answer into word-sized pieces so the stream shows it arriving. */
const pieces = (text: string): string[] => text.match(/\S+\s*|\s+/g) ?? [];

export const askRoutes = new Hono<UserVars>().post(
  '/',
  requireUserOrVisitor,
  askIpLimit,
  async (c) => {
    const parsed = AskBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return problem(c, 400, 'VALIDATION_FAILED', 'Send { question } of 1 to 500 characters.');
    }
    const me = c.get('user');
    if (me.batchId) {
      // A visitor asks about its own batch only, and under a small shared daily cap that is counted
      // apart from the eval budget (decision 0048).
      if (parsed.data.batchId && parsed.data.batchId !== me.batchId) {
        return problem(c, 404, 'NOT_FOUND', 'No such batch.');
      }
      parsed.data.batchId = me.batchId;
      if (!(await takeVisitorAsk(c.env))) {
        return problem(
          c,
          429,
          'RATE_LIMITED',
          "Ask's daily demo limit is reached. Try again tomorrow.",
          { scope: 'visitor-daily' },
          { 'retry-after': '3600' },
        );
      }
    }
    let out: Awaited<ReturnType<typeof answerQuestion>>;
    try {
      out = await answerQuestion(await depsFactory(c.env), {
        question: parsed.data.question,
        ...(parsed.data.batchId ? { batchId: parsed.data.batchId } : {}),
        stepKey: `ask:${crypto.randomUUID()}`,
      });
    } catch (e) {
      if (e instanceof QuotaExhaustedError) {
        return problem(
          c,
          429,
          'RATE_LIMITED',
          'The model quota for today is used up. Try again tomorrow.',
        );
      }
      throw e;
    }
    // The answer is checked before any of it is sent, then streamed as an AI SDK UI message stream.
    const stream = createUIMessageStream({
      execute: ({ writer }) => {
        writer.write({ type: 'text-start', id: 'a1' });
        for (const delta of pieces(out.answer))
          writer.write({ type: 'text-delta', id: 'a1', delta });
        writer.write({ type: 'text-end', id: 'a1' });
        const data: AskCitationsData = { verified: out.verified, links: out.links };
        writer.write({ type: 'data-citations', data });
      },
    });
    return createUIMessageStreamResponse({ stream });
  },
);
