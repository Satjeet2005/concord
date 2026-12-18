/** Worker bindings and secrets this API reads. Names match wrangler.jsonc. */
export interface Env {
  DB: D1Database;
  CONFIG: KVNamespace;
  /** Workers rate-limiting binding (10 per 60 s). Finding F6: confirm it works on the Free plan. */
  RATE_LIMITER: RateLimit;
  /** One Workflow instance per batch. T-18 puts the BatchAgent in front of it. */
  RECONCILE: Workflow;
  AI_GATEWAY_ID: string;
  /** Secrets, set with `wrangler secret put` */
  HASH_PEPPER: string;
  CI_TOKEN: string;
}
