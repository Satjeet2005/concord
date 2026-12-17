/** Worker bindings and secrets this API reads. Names match wrangler.jsonc. */
export interface Env {
  DB: D1Database;
  CONFIG: KVNamespace;
  AI_GATEWAY_ID: string;
  /** Secrets, set with `wrangler secret put` */
  HASH_PEPPER: string;
  CI_TOKEN: string;
}
