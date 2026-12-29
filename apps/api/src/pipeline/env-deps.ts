import { ModelsConfig, PricesConfig } from '@concord/contracts';
import models from '../../config/models.default.json';
import prices from '../../config/prices.default.json';
import recordings from '../../config/replay/recordings.json';
import { makeDb } from '../db/client';
import type { Env } from '../env';
import { loadLimits } from '../limits';
import {
  D1Throttle,
  d1RequestGate,
  d1Sink,
  googleModel,
  type LlmDeps,
  type ReplayRecord,
  workerReplay,
} from '../llm';
import { ChainExtractor } from '../parse/chain-extractor';
import { CustomExtractor } from '../parse/custom-extractor';
import { UnpdfExtractor } from '../parse/unpdf-extractor';
import { VectorizeStore, WorkersAiEmbedder } from '../rag';
import { D1BlobStore } from '../storage';
import { meterD1, meterFetch, meterService, type SubrequestMeter } from './meter';
import { routePolicy, taxRoundingPaise } from './policy';
import type { PipelineDeps } from './types';

/**
 * The pipeline's dependencies from the Worker's bindings. The model config is the committed
 * default unless KV holds `config:models` (replaceable at runtime, PRD "Config"). Workers AI is not
 * resolved here (no provider package for it is approved), so the chain skips it.
 */
export async function pipelineDeps(
  env: Env,
  report: PipelineDeps['report'],
  now: () => number = Date.now,
  meter?: SubrequestMeter,
  batchId?: string,
): Promise<PipelineDeps> {
  if (meter) {
    env = {
      ...env,
      DB: meterD1(env.DB, meter),
      CONFIG: meterService(env.CONFIG, meter),
      AI: meterService(env.AI, meter),
      POLICY_INDEX: meterService(env.POLICY_INDEX, meter),
    };
  }
  const kvModels = await env.CONFIG.get('config:models');
  const cfg = ModelsConfig.parse(kvModels ? JSON.parse(kvModels) : models);
  const primary = cfg.purposes.extract[0] ?? 'gemini-3.5-flash-lite';
  const db = makeDb(env.DB);
  const gate = batchId
    ? d1RequestGate(env.DB, batchId, (await loadLimits(env.CONFIG)).batch.geminiRequests, now)
    : undefined;
  const limitRaw = Number(await env.CONFIG.get('config:explain_limit'));
  const llm: LlmDeps = {
    models: cfg,
    prices: PricesConfig.parse(prices),
    // One per-minute budget for every Workflow instance, kept in D1 (decision 0044).
    throttle: new D1Throttle(env.DB, now),
    sink: d1Sink(db),
    // Recorded answers for the sample documents (decision 0043): D1 first, then the bundled file.
    replay: workerReplay(db, recordings as Record<string, ReplayRecord>, now),
    resolve: (key) => {
      const entry = cfg.models[key];
      const { GOOGLE_GENERATIVE_AI_API_KEY: apiKey, AI_GATEWAY_TOKEN: token } = env;
      const accountId = env.CLOUDFLARE_ACCOUNT_ID;
      if (entry?.provider !== 'google' || !apiKey || !token || !accountId) return null;
      return googleModel({
        apiKey,
        modelId: entry.modelId,
        gateway: { accountId, gatewayId: env.AI_GATEWAY_ID, token },
        ...(meter ? { fetchImpl: meterFetch(meter) } : {}),
        ...(gate ? { gate } : {}),
      });
    },
  };
  void primary;
  return {
    db,
    blobs: new D1BlobStore(env.DB),
    extractor: new ChainExtractor(new CustomExtractor(), new UnpdfExtractor()),
    llm,
    policy: { taxRoundingPaise },
    routePolicy,
    pepper: env.HASH_PEPPER,
    ...(Number.isInteger(limitRaw) && limitRaw > 0 ? { explainLimit: limitRaw } : {}),
    rag: {
      embedder: new WorkersAiEmbedder(env.AI, db),
      store: new VectorizeStore(env.POLICY_INDEX),
    },
    now,
    report,
  };
}
