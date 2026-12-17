import { effectiveRpm, ModelsConfig, PricesConfig } from '@concord/contracts';
import { describe, expect, it } from 'vitest';

import modelsDefault from '../config/models.default.json';
import pricesDefault from '../config/prices.default.json';

const files: Record<string, unknown> = {
  'models.default.json': modelsDefault,
  'prices.default.json': pricesDefault,
};
const load = (name: string): unknown => files[name];

describe('default config files', () => {
  it('models.default.json matches the ModelsConfig schema', () => {
    const cfg = ModelsConfig.parse(load('models.default.json'));
    expect(cfg.purposes.ask[0]).toBe('gemini-3.8-flash');
    expect(cfg.purposes.extract[0]).toBe('gemini-3.5-flash-lite');
  });

  it('throttles to 80% of the published limits (12 and 4 RPM)', () => {
    const cfg = ModelsConfig.parse(load('models.default.json'));
    const rpm = (key: string): number => {
      const m = cfg.models[key];
      if (!m) throw new Error(`missing model ${key}`);
      return effectiveRpm(m);
    };
    expect(rpm('gemini-3.5-flash-lite')).toBe(12);
    expect(rpm('gemini-3.8-flash')).toBe(4);
  });

  it('prices.default.json is valid, free-tier models bill 0, and covers every model', () => {
    const models = ModelsConfig.parse(load('models.default.json'));
    const prices = PricesConfig.parse(load('prices.default.json'));
    for (const key of Object.keys(models.models)) {
      const p = prices.models[key];
      expect(p, key).toBeDefined();
      expect(p?.billed.inputPer1MTokMicroInr).toBe(0);
      expect(p?.billed.outputPer1MTokMicroInr).toBe(0);
    }
  });
});
