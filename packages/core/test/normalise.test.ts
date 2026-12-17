import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  formatMilli,
  formatPaise,
  formatRateBp,
  GSTIN_STATE_CODES,
  normaliseAmount,
  normaliseDate,
  normaliseGstinText,
  normaliseInvoiceNumber,
  normalisePlaceOfSupply,
  normaliseQuantity,
  normaliseRate,
} from '../src/index';

const okValue = <T>(r: { ok: true; value: T } | { ok: false; reason: string }): T | string =>
  r.ok ? r.value : `ERR:${r.reason}`;

describe('normaliseAmount: integer paise', () => {
  const positive: Array<[string, number]> = [
    ['₹ 6,57,500.00', 65_750_000],
    ['Rs.657500', 65_750_000],
    ['INR 6,57,500/-', 65_750_000],
    ['657,500.00', 65_750_000], // western grouping
    ['Rs. 1,24,500.5', 12_450_050], // one decimal digit
    ['0.07', 7],
    ['₹0', 0],
    ['  ₹ 12,34,56,789.99 ', 1_234_567_8999],
    ['1,000', 100_000],
    ['999', 99_900],
  ];
  for (const [input, paise] of positive) {
    it(`reads ${JSON.stringify(input)} as ${paise}`, () => {
      expect(okValue(normaliseAmount(input))).toBe(paise);
    });
  }

  const negative: Array<[string, string]> = [
    ['₹ 100.001', 'TOO_MANY_DECIMALS'],
    ['12.345,00', 'INVALID'],
    ['1,2,3', 'BAD_GROUPING'],
    ['12,34', 'BAD_GROUPING'],
    ['', 'EMPTY'],
    ['₹', 'EMPTY'],
    ['abc', 'INVALID'],
    ['-500', 'INVALID'],
    ['1e5', 'INVALID'],
    ['₹ 10 20', 'INVALID'],
    ['99999999999999999999', 'TOO_LARGE'],
  ];
  for (const [input, reason] of negative) {
    it(`rejects ${JSON.stringify(input)} with ${reason}`, () => {
      expect(okValue(normaliseAmount(input))).toBe(`ERR:${reason}`);
    });
  }

  it('never goes through a float: 0.29 is 29 paise, not 28', () => {
    expect(okValue(normaliseAmount('0.29'))).toBe(29);
    expect(okValue(normaliseAmount('1.15'))).toBe(115);
  });
});

describe('normaliseQuantity: milli-units plus UOM', () => {
  const positive: Array<[string, { milli: number; uom: string | null }]> = [
    ['10', { milli: 10_000, uom: null }],
    ['10.000', { milli: 10_000, uom: null }],
    ['2.5 kg', { milli: 2_500, uom: 'KG' }],
    ['2.5kg', { milli: 2_500, uom: 'KG' }],
    ['1,250 PCS', { milli: 1_250_000, uom: 'PCS' }],
    ['0.001 mtr', { milli: 1, uom: 'MTR' }],
    ['0', { milli: 0, uom: null }],
  ];
  for (const [input, want] of positive) {
    it(`reads ${JSON.stringify(input)}`, () => {
      expect(okValue(normaliseQuantity(input))).toEqual(want);
    });
  }
  const negative: Array<[string, string]> = [
    ['2.5001 kg', 'TOO_MANY_DECIMALS'],
    ['', 'EMPTY'],
    ['kg', 'INVALID'],
    ['-3', 'INVALID'],
    ['ten', 'INVALID'],
    ['2.5 kg extra', 'INVALID'],
  ];
  for (const [input, reason] of negative) {
    it(`rejects ${JSON.stringify(input)} with ${reason}`, () => {
      expect(okValue(normaliseQuantity(input))).toBe(`ERR:${reason}`);
    });
  }
});

describe('normaliseDate: ISO, slashes are DD/MM', () => {
  const positive: Array<[string, string]> = [
    ['03/11/2026', '2026-11-03'],
    ['03-Nov-26', '2026-11-03'],
    ['3rd Nov 2026', '2026-11-03'],
    ['2026-11-03', '2026-11-03'],
    ['3 November 2026', '2026-11-03'],
    ['03-11-2026', '2026-11-03'],
    ['1st Jan 2027', '2027-01-01'],
    ['29/02/2028', '2028-02-29'], // leap year
    ['12/01/2026', '2026-01-12'], // DD/MM, not MM/DD
    ['22nd SEP 2025', '2025-09-22'],
    ['5 Sept 2026', '2026-09-05'],
  ];
  for (const [input, iso] of positive) {
    it(`reads ${JSON.stringify(input)} as ${iso}`, () => {
      expect(okValue(normaliseDate(input))).toBe(iso);
    });
  }
  const negative: Array<[string, string]> = [
    ['31/02/2026', 'IMPOSSIBLE_DATE'],
    ['29/02/2027', 'IMPOSSIBLE_DATE'],
    ['13/13/2026', 'IMPOSSIBLE_DATE'],
    ['00/01/2026', 'IMPOSSIBLE_DATE'],
    ['2026-02-30', 'IMPOSSIBLE_DATE'],
    ['31-Apr-26', 'IMPOSSIBLE_DATE'],
    ['3rd Foo 2026', 'INVALID'],
    ['3rd Janu 2026', 'INVALID'], // a month word must be a name, a 3-letter abbreviation or `Sept`
    ['3rd Ja 2026', 'INVALID'],
    ['', 'EMPTY'],
    ['2026', 'INVALID'],
    ['11/2026', 'INVALID'],
  ];
  for (const [input, reason] of negative) {
    it(`rejects ${JSON.stringify(input)} with ${reason}`, () => {
      expect(okValue(normaliseDate(input))).toBe(`ERR:${reason}`);
    });
  }
});

describe('normaliseGstinText: shape only (the check digit is a T-11 rule)', () => {
  it('uppercases and strips spaces and hyphens', () => {
    expect(okValue(normaliseGstinText('29 AABCN 4821K 1ZA'))).toBe('29AABCN4821K1ZA');
    expect(okValue(normaliseGstinText('29-aabcn4821k1za'))).toBe('29AABCN4821K1ZA');
    expect(okValue(normaliseGstinText('27AAFCV9134M1ZQ'))).toBe('27AAFCV9134M1ZQ');
  });
  it('rejects the wrong length, symbols and empty input', () => {
    expect(okValue(normaliseGstinText('29AABCN4821K1Z'))).toBe('ERR:BAD_LENGTH');
    expect(okValue(normaliseGstinText('29AABCN4821K1ZAA'))).toBe('ERR:BAD_LENGTH');
    expect(okValue(normaliseGstinText('29AABCN4821K1Z#'))).toBe('ERR:INVALID');
    expect(okValue(normaliseGstinText(' '))).toBe('ERR:EMPTY');
  });
  it('does not judge validity: a wrong check digit still normalises', () => {
    expect(okValue(normaliseGstinText('29AABCN4821K1Z0'))).toBe('29AABCN4821K1Z0');
  });
});

describe('normaliseInvoiceNumber', () => {
  const positive: Array<[string, string]> = [
    ['INV/0042', 'INV42'],
    ['inv-42', 'INV42'],
    ['#INV 42', 'INV42'],
    ['12/007', '12-7'], // two digit runs stay apart
    ['1/27', '1-27'],
    ['INV/26-27/0042', 'INV26-27-42'],
    ['00077/2026', '77-2026'], // leading zeros go per digit run
    ['INV-000', 'INV0'], // an all-zero run keeps one zero
    ['AB/12-C', 'AB12C'], // separators next to letters go
    ['  inv / 007  ', 'INV7'],
    ['12 007', '12-7'],
  ];
  for (const [input, want] of positive) {
    it(`reads ${JSON.stringify(input)} as ${want}`, () => {
      expect(okValue(normaliseInvoiceNumber(input))).toBe(want);
    });
  }
  it('rejects empty input and a number made only of separators', () => {
    expect(okValue(normaliseInvoiceNumber(''))).toBe('ERR:EMPTY');
    expect(okValue(normaliseInvoiceNumber(' / - # '))).toBe('ERR:EMPTY');
  });
  it('rejects characters outside letters, digits and the stripped separators', () => {
    expect(okValue(normaliseInvoiceNumber('INV@42'))).toBe('ERR:INVALID');
  });
  it('keeps two different numbers different', () => {
    expect(okValue(normaliseInvoiceNumber('INV/42'))).not.toBe(
      okValue(normaliseInvoiceNumber('INV/43')),
    );
  });
});

describe('normaliseRate: basis points', () => {
  const positive: Array<[string, number]> = [
    ['18%', 1800],
    ['18.00 %', 1800],
    ['IGST @18', 1800],
    ['CGST @ 9%', 900],
    ['2.5%', 250],
    ['0.25 %', 25],
    ['0', 0],
    ['5', 500],
    ['100%', 10_000],
  ];
  for (const [input, bp] of positive) {
    it(`reads ${JSON.stringify(input)} as ${bp}`, () => {
      expect(okValue(normaliseRate(input))).toBe(bp);
    });
  }
  const negative: Array<[string, string]> = [
    ['18.001%', 'TOO_MANY_DECIMALS'],
    ['101%', 'OUT_OF_RANGE'],
    ['100.01%', 'OUT_OF_RANGE'],
    ['-5%', 'INVALID'],
    ['eighteen', 'INVALID'],
    ['', 'EMPTY'],
    ['%', 'EMPTY'],
  ];
  for (const [input, reason] of negative) {
    it(`rejects ${JSON.stringify(input)} with ${reason}`, () => {
      expect(okValue(normaliseRate(input))).toBe(`ERR:${reason}`);
    });
  }
});

describe('normalisePlaceOfSupply: state code', () => {
  const positive: Array<[string, string]> = [
    ['Maharashtra', '27'],
    ['27-Maharashtra', '27'],
    ['27 - Maharashtra', '27'],
    ['Maharashtra (27)', '27'],
    ['MH', '27'],
    ['mh', '27'],
    ['27', '27'],
    ['  karnataka ', '29'],
    ['Jammu & Kashmir', '01'],
    ['Andaman and Nicobar Islands', '35'],
    ['9', '09'],
    ['TS', '36'],
  ];
  for (const [input, code] of positive) {
    it(`reads ${JSON.stringify(input)} as ${code}`, () => {
      expect(okValue(normalisePlaceOfSupply(input))).toBe(code);
    });
  }
  const negative: Array<[string, string]> = [
    ['Atlantis', 'UNKNOWN_STATE'],
    ['25', 'UNKNOWN_STATE'], // merged into 26
    ['28', 'UNKNOWN_STATE'], // retired
    ['XX', 'UNKNOWN_STATE'],
    ['27-Karnataka', 'STATE_CONFLICT'],
    ['', 'EMPTY'],
  ];
  for (const [input, reason] of negative) {
    it(`rejects ${JSON.stringify(input)} with ${reason}`, () => {
      expect(okValue(normalisePlaceOfSupply(input))).toBe(`ERR:${reason}`);
    });
  }
  it('knows every state and territory that has a name', () => {
    for (const [code, name] of Object.entries(GSTIN_STATE_CODES)) {
      expect(okValue(normalisePlaceOfSupply(name))).toBe(code);
      expect(okValue(normalisePlaceOfSupply(`${code}-${name}`))).toBe(code);
    }
  });
});

describe('idempotence: normalise(normalise(x)) = normalise(x)', () => {
  const messy = fc.string({ maxLength: 24 });

  it('amount: parsing the canonical text gives the same paise', async () => {
    await fc.assert(
      fc.property(fc.nat({ max: Number.MAX_SAFE_INTEGER }), (paise) => {
        expect(okValue(normaliseAmount(formatPaise(paise)))).toBe(paise);
      }),
    );
  });
  it('amount: any accepted text survives a round trip through its canonical text', async () => {
    await fc.assert(
      fc.property(messy, (s) => {
        const a = normaliseAmount(s);
        if (a.ok) expect(okValue(normaliseAmount(formatPaise(a.value)))).toBe(a.value);
      }),
    );
  });
  it('quantity: canonical text round-trips', async () => {
    await fc.assert(
      fc.property(
        fc.nat({ max: 1_000_000_000 }),
        fc.constantFrom(null, 'KG', 'PCS', 'MTR'),
        (milli, uom) => {
          const r = normaliseQuantity(formatMilli(milli, uom));
          expect(okValue(r)).toEqual({ milli, uom });
        },
      ),
    );
  });
  it('rate: canonical text round-trips', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), (bp) => {
        expect(okValue(normaliseRate(formatRateBp(bp)))).toBe(bp);
      }),
    );
  });
  it('date: a valid ISO date is its own normal form', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 40_000 }), (days) => {
        const iso = new Date(Date.UTC(1990, 0, 1 + days)).toISOString().slice(0, 10);
        expect(okValue(normaliseDate(iso))).toBe(iso);
      }),
    );
  });
  it('date: any accepted text normalises to a fixed point', async () => {
    await fc.assert(
      fc.property(messy, (s) => {
        const a = normaliseDate(s);
        if (a.ok) expect(okValue(normaliseDate(a.value))).toBe(a.value);
      }),
    );
  });
  it('gstin text, invoice number and place of supply are fixed points of themselves', async () => {
    await fc.assert(
      fc.property(messy, (s) => {
        for (const f of [normaliseGstinText, normaliseInvoiceNumber, normalisePlaceOfSupply]) {
          const a = f(s);
          if (a.ok) expect(okValue(f(a.value))).toBe(a.value);
        }
      }),
    );
  });
  it('invoice number: separators, case and zero padding never make two numbers differ', async () => {
    await fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z]{1,4}$/),
        fc.integer({ min: 1, max: 999_999 }),
        fc.constantFrom('', '/', '-', ' ', '#'),
        fc.nat({ max: 4 }),
        (prefix, n, sep, pad) => {
          const plain = normaliseInvoiceNumber(`${prefix}${n}`);
          const messyForm = normaliseInvoiceNumber(
            `#${prefix.toLowerCase()}${sep}${'0'.repeat(pad)}${n}`,
          );
          expect(okValue(messyForm)).toBe(okValue(plain));
        },
      ),
    );
  });
  it('invoice number: inputs whose digit-run sequences differ never normalise to the same value', async () => {
    const piece = fc.oneof(
      fc.stringMatching(/^[A-Za-z]{1,3}$/),
      fc.stringMatching(/^[0-9]{1,4}$/),
      fc.constantFrom('/', '-', ' ', '#', '0'),
    );
    const input = fc.array(piece, { minLength: 1, maxLength: 7 }).map((p) => p.join(''));
    const runs = (s: string) => (s.match(/\d+/g) ?? []).map((r) => r.replace(/^0+(?=\d)/, ''));
    await fc.assert(
      fc.property(input, input, (a, b) => {
        const na = normaliseInvoiceNumber(a);
        const nb = normaliseInvoiceNumber(b);
        if (!na.ok || !nb.ok) return;
        const same = JSON.stringify(runs(a)) === JSON.stringify(runs(b));
        // a distinct digit-run sequence must give a distinct value; the letters matter too
        if (!same) expect(na.value).not.toBe(nb.value);
      }),
      { numRuns: 2000 },
    );
  });
});
