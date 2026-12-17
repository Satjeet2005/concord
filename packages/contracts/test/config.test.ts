import { describe, expect, it } from 'vitest';
import { effectiveRpm, ModelsConfig, PricesConfig, priceOn } from '../src/index';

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
    store: 'd1',
    table: 'model_usage',
    resetTimeZone: 'America/Los_Angeles',
  },
};

describe('ModelsConfig', () => {
  it('counts daily usage in the D1 model_usage table, not KV (decision 0015)', () => {
    expect(ModelsConfig.safeParse(base).success).toBe(true);
    const kv = { ...base, usage: { ...base.usage, store: 'kv' } };
    expect(ModelsConfig.safeParse(kv).success).toBe(false);
    const wrongTable = { ...base, usage: { ...base.usage, table: 'usage' } };
    expect(ModelsConfig.safeParse(wrongTable).success).toBe(false);
  });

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
  const rate = { inputPer1MTokMicroUsd: 750_000, outputPer1MTokMicroUsd: 3_750_000 };
  const entry = (validFrom: string | null, validTo: string | null) => ({
    validFrom,
    validTo,
    ...rate,
  });
  const cfg = (paidEquivalent: unknown) => ({
    version: 1,
    currency: 'USD',
    usdToInr: null,
    source: { url: 'https://example.test/pricing', readOn: '2026-12-17', tier: 'standard' },
    models: {
      m: {
        billed: { inputPer1MTokMicroUsd: 0, outputPer1MTokMicroUsd: 0 },
        paidEquivalent,
      },
    },
  });

  it('accepts adjacent windows and a null (no reference price) model', () => {
    expect(
      PricesConfig.safeParse(cfg([entry(null, '2026-12-31'), entry('2027-01-01', null)])).success,
    ).toBe(true);
    expect(PricesConfig.safeParse(cfg(null)).success).toBe(true);
  });

  it('rejects overlapping windows', () => {
    const bad = cfg([entry(null, '2027-01-01'), entry('2027-01-01', null)]);
    expect(PricesConfig.safeParse(bad).success).toBe(false);
  });

  it('rejects two open-ended windows and an inverted window', () => {
    expect(
      PricesConfig.safeParse(cfg([entry(null, null), entry('2027-01-01', null)])).success,
    ).toBe(false);
    expect(PricesConfig.safeParse(cfg([entry('2027-02-01', '2027-01-01')])).success).toBe(false);
  });

  it('rejects a negative billed price', () => {
    const bad = cfg(null);
    bad.models.m.billed.inputPer1MTokMicroUsd = -1;
    expect(PricesConfig.safeParse(bad).success).toBe(false);
  });

  it('rejects a malformed date and a negative reference price', () => {
    expect(PricesConfig.safeParse(cfg([entry('1/1/2027', null)])).success).toBe(false);
    const neg = { ...entry(null, null), inputPer1MTokMicroUsd: -1 };
    expect(PricesConfig.safeParse(cfg([neg])).success).toBe(false);
  });

  it('priceOn picks the entry by date, inclusive at both ends', () => {
    const old = { ...entry(null, '2026-12-31'), inputPer1MTokMicroUsd: 750_000 };
    const doubled = { ...entry('2027-01-01', null), inputPer1MTokMicroUsd: 1_500_000 };
    const entries = [old, doubled];
    expect(priceOn(entries, '2026-12-17')?.inputPer1MTokMicroUsd).toBe(750_000);
    expect(priceOn(entries, '2026-12-31')?.inputPer1MTokMicroUsd).toBe(750_000);
    expect(priceOn(entries, '2027-01-01')?.inputPer1MTokMicroUsd).toBe(1_500_000);
    expect(priceOn(entries, '2030-06-01')?.inputPer1MTokMicroUsd).toBe(1_500_000);
  });

  it('priceOn returns undefined when no window covers the date or there is no price', () => {
    const only = [entry('2027-01-01', '2027-12-31')];
    expect(priceOn(only, '2026-12-31')).toBeUndefined();
    expect(priceOn(null, '2026-12-31')).toBeUndefined();
  });
});
