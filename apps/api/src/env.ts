import type { BatchAgent } from './agent/batch-agent';

/** Worker bindings and secrets this API reads. Names match wrangler.jsonc. */
export interface Env {
  DB: D1Database;
  CONFIG: KVNamespace;
  /** One Workflow instance per batch. T-18 puts the BatchAgent in front of it. */
  RECONCILE: Workflow;
  AI_GATEWAY_ID: string;
  /** Workers AI (embeddings) and the policy index. */
  AI: Ai;
  POLICY_INDEX: VectorizeIndex;
  /** The batch's live-state Durable Object (Agents SDK). */
  BATCH_AGENT: DurableObjectNamespace<BatchAgent>;
  /** The web build (static assets). Absent in an API-only deploy and in tests. */
  ASSETS?: Fetcher;
  /** Secrets, set with `wrangler secret put` */
  HASH_PEPPER: string;
  CI_TOKEN: string;
  /** Model access for the pipeline, set with `wrangler secret put`. Without them extraction cannot call a model. */
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  AI_GATEWAY_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
}
