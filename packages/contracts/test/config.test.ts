import { describe, expect, it } from 'vitest';
import { effectiveRpm, ModelsConfig, PricesConfig } from '../src/index';

const base = {
  version: 1,
  models: {
    lite: {
      provider: 'google',
      modelId: 'm-lite',
      rpm: 15,
      tpm: 250000,
      rpd: 500,
      throttlePct: 80,
    },
    flash: {
      provider: 'google',
      modelId: 'm-flash',
      rpm: 5,
      tpm: 250000,
      rpd: 20,
      throttlePct: 80,
    },
  },
  purposes: { classify: ['lite'], extract: ['lite'], agent: ['lite'], ask: ['flash', 'lite'] },
  embed: '@cf/baai/bge-base-en-v1.5',
  usage: {
    store: 'kv',
    keyPattern: 'usage:{model}:{pacificDate}',
    resetTimeZone: 'America/Los_Angeles',
  },
};

describe('ModelsConfig', () => {
  it('accepts a valid config', () => {
    expect(ModelsConfig.safeParse(base).success).toBe(true);
  });

  it('rejects a purpose chain that names an unknown model', () => {
    const bad = { ...base, purposes: { ...base.purposes, ask: ['flash', 'ghost'] } };
    expect(ModelsConfig.safeParse(bad).success).toBe(false);
  });

  it('rejects an empty chain and a throttle above 100%', () => {
    expect(
      ModelsConfig.safeParse({ ...base, purposes: { ...base.purposes, ask: [] } }).success,
    ).toBe(false);
    const hot = {
      ...base,
      models: { ...base.models, lite: { ...base.models.lite, throttlePct: 120 } },
    };
    expect(ModelsConfig.safeParse(hot).success).toBe(false);
  });

  it('throttles to a percentage of the RPM limit, rounding down', () => {
    expect(effectiveRpm({ rpm: 15, throttlePct: 80 })).toBe(12);
    expect(effectiveRpm({ rpm: 5, throttlePct: 80 })).toBe(4);
    expect(effectiveRpm({ rpm: 1, throttlePct: 80 })).toBe(1);
  });
});

describe('PricesConfig', () => {
  it('accepts zero billed prices with no paid-equivalent yet', () => {
    const ok = {
      version: 1,
      currency: 'INR',
      usdToInr: null,
      models: {
        lite: {
          billed: { inputPer1MTokMicroInr: 0, outputPer1MTokMicroInr: 0 },
          paidEquivalent: null,
        },
      },
    };
    expect(PricesConfig.safeParse(ok).success).toBe(true);
  });

  it('rejects negative prices', () => {
    const bad = {
      version: 1,
      currency: 'INR',
      usdToInr: null,
      models: {
        lite: {
          billed: { inputPer1MTokMicroInr: -1, outputPer1MTokMicroInr: 0 },
          paidEquivalent: null,
        },
      },
    };
    expect(PricesConfig.safeParse(bad).success).toBe(false);
  });
});
