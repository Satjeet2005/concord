import { ModelsConfig } from '@concord/contracts';
import models from '../../config/models.default.json';

/** The default model config with no requests-per-minute pacing, so a test that makes many calls does not wait. */
export function noPacing(): ModelsConfig {
  const cfg = ModelsConfig.parse(structuredClone(models));
  for (const m of Object.values(cfg.models))
    if ('rpm' in m && m.rpm !== undefined) m.rpm = 1_000_000;
  return cfg;
}
