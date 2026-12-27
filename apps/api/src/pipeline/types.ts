import type { ConcordEvent } from '@concord/contracts';
import type { RoutePolicy } from '@concord/core';
import type { Db } from '../db/client';
import type { LlmDeps } from '../llm';
import type { PdfTextExtractor } from '../parse/extractor';
import type { Embedder, VectorStore } from '../rag';
import type { BlobStore } from '../storage';

/** Everything a pipeline step needs, built once per Workflow run from the Worker's bindings. */
export interface PipelineDeps {
  db: Db;
  blobs: BlobStore;
  extractor: PdfTextExtractor;
  llm: LlmDeps;
  /** `taxRoundingPaise` from the AP policy (the implied-rate tolerance). */
  policy: { taxRoundingPaise: number };
  routePolicy: RoutePolicy;
  /** The peppered-hash secret for bank accounts (HASH_PEPPER). */
  pepper: string;
  /**
   * Caps how many invoices the agent explains in one batch (KV `config:explain_limit`, absent: no cap).
   * Invoices are picked to cover as many exception codes as possible; the rest keep their rule-based
   * status and get the deterministic template. A quota guard for real-model runs.
   */
  explainLimit?: number;
  /** Policy and contract retrieval for the exception agent's search tools. Absent: the tools return nothing. */
  rag?: { embedder: Embedder; store: VectorStore };
  now: () => number;
  /** A progress event for clients. Best-effort: it may repeat when a Workflow replays. */
  report: (e: ConcordEvent) => Promise<void> | void;
}

export interface StepOptions {
  /** `llm` steps retry 3 times with exponential backoff; pure steps retry once (PRD "Retries"). */
  kind: 'llm' | 'pure';
}

/**
 * The slice of a Workflow step the pipeline uses. The real one wraps `step.do`; tests use a fake
 * that memoises by name and retries like Workflows do, so a forced failure can be replayed.
 */
export interface StepRunner {
  do<T>(name: string, opts: StepOptions, fn: () => Promise<T>): Promise<T>;
}

/** What a step returns when it fails in an expected way: a reason, not a throw, so one bad PDF never stops the batch. */
export type Failed = { failed: string; detail?: string };
export const isFailed = (r: unknown): r is Failed =>
  typeof r === 'object' && r !== null && 'failed' in r;
