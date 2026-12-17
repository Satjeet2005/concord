import { effectiveRpm, ModelsConfig, PricesConfig, priceOn } from '@concord/contracts';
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
      expect(p?.billed.inputPer1MTokMicroUsd).toBe(0);
      expect(p?.billed.outputPer1MTokMicroUsd).toBe(0);
    }
  });

  it('records the Gemini standard-tier prices read on 2026-12-17, picked by call date', () => {
    const prices = PricesConfig.parse(load('prices.default.json'));
    expect(prices.source).toEqual({
      url: 'https://aistudio.google.com/docs/pricing',
      readOn: '2026-12-17',
      tier: 'standard',
    });
    expect(prices.usdToInr).toBeNull();
    const flash = prices.models['gemini-3.8-flash']?.paidEquivalent;
    expect(priceOn(flash, '2026-12-31')).toMatchObject({
      inputPer1MTokMicroUsd: 750_000,
      outputPer1MTokMicroUsd: 3_750_000,
    });
    expect(priceOn(flash, '2027-01-01')).toMatchObject({
      inputPer1MTokMicroUsd: 1_500_000,
      outputPer1MTokMicroUsd: 7_500_000,
    });
    const lite = prices.models['gemini-3.5-flash-lite']?.paidEquivalent;
    expect(lite).toHaveLength(1);
    for (const date of ['2026-12-17', '2027-06-01']) {
      expect(priceOn(lite, date)).toMatchObject({
        inputPer1MTokMicroUsd: 300_000,
        outputPer1MTokMicroUsd: 2_500_000,
      });
    }
  });
});
