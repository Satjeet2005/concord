/**
 * Recorded model responses for the sample documents (decision 0043). A sample batch replays them
 * instead of asking the provider, so it costs no quota and finishes the same way every time.
 * The key is (document sha256, `prompt@version`, model key, call kind).
 */

export interface ReplayRecord {
  /** The validated output the caller received (extraction entries, classify answer, agent answer). */
  output: unknown;
  /** Token counts and latency of the live call, replayed as the logged numbers and the wait. */
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  /** Tool calls the agent made, replayed as progress events. */
  toolCalls: Array<{ toolName: string; input: unknown }>;
  /** Anything the caller needs to rebuild after a replay (the agent: which ids its tools returned). */
  meta?: unknown;
}

export interface ReplayStore {
  /** True when the sha256 is one of the pre-loaded sample documents. Only those are recorded or replayed. */
  isSample(sha256: string): Promise<boolean>;
  get(key: string): Promise<ReplayRecord | undefined>;
  put(key: string, record: ReplayRecord): Promise<void>;
}

/** What a caller says about a call so it can be replayed or recorded. */
export interface ReplayRequest {
  /** sha256 of the document the call is about. */
  docHash: string;
  /** `extract`, `repair`, `classify`, `agent:1`, `agent:2`. Part of the key. */
  kind: string;
  /** Read after a live call, to store with the record. */
  meta?: () => unknown;
  /** The caller records the result itself, after it has checked it (the agent). */
  deferRecord?: boolean;
}

export const replayKey = (
  docHash: string,
  promptVersion: string,
  model: string,
  kind: string,
): string => `${docHash}|${promptVersion}|${model}|${kind}`;

/** The longest wait a replayed call imitates, so a slow recording never stalls a demo. */
export const MAX_REPLAY_WAIT_MS = 4000;

/** Looks in each store in order; writes go to the first. */
export function layeredReplay(
  first: ReplayStore,
  ...rest: Array<Pick<ReplayStore, 'get'>>
): ReplayStore {
  return {
    isSample: (s) => first.isSample(s),
    async get(key) {
      const a = await first.get(key);
      if (a) return a;
      for (const s of rest) {
        const b = await s.get(key);
        if (b) return b;
      }
      return undefined;
    },
    put: (k, r) => first.put(k, r),
  };
}

/** A store backed by a plain map (the bundled recordings, and tests). */
export function mapReplay(
  records: Record<string, ReplayRecord>,
  samples: Iterable<string> = [],
): ReplayStore & { records: Map<string, ReplayRecord> } {
  const map = new Map(Object.entries(records));
  const known = new Set(samples);
  return {
    records: map,
    isSample: async (s) => known.has(s),
    get: async (k) => map.get(k),
    put: async (k, r) => {
      map.set(k, r);
    },
  };
}
