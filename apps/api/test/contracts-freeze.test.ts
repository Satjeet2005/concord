import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as contracts from '@concord/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/**
 * Contracts 1.0.0 freeze. Every exported zod schema is turned into JSON Schema and hashed. Any change
 * to a request, response or event shape changes the hash and fails here. A deliberate change means:
 * bump the version in package.json (additive: minor; breaking: major), note it in CHANGELOG.md,
 * then update the pinned values below. Event schema v1 (`v: 1` on every event) is pinned on its own
 * so an event change cannot hide in a response change.
 */
const hash = (schemas: [string, z.ZodType][]) =>
  createHash('sha256')
    .update(
      JSON.stringify(schemas.map(([n, s]) => [n, z.toJSONSchema(s, { unrepresentable: 'any' })])),
    )
    .digest('hex');

const all = Object.entries(contracts)
  .filter(([, v]) => v instanceof z.ZodType)
  .sort(([a], [b]) => a.localeCompare(b)) as [string, z.ZodType][];
const events = all.filter(([n]) => /Event/.test(n));

const pkg = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../../packages/contracts/package.json'), 'utf8'),
) as { version: string };

describe('contracts freeze', () => {
  it('is at the frozen version', () => {
    expect(pkg.version).toBe('1.5.0');
  });
  it('pins the event schema (v1)', () => {
    expect(events.map(([n]) => n)).toContain('ConcordEvent');
    expect(hash(events)).toBe('9489c542eb569504bae357aa6c7332e1f8413dab0eb6b5342f4b68dfeb227074');
  });
  it('pins every exported schema', () => {
    expect(all.length).toBeGreaterThan(60);
    expect(hash(all)).toBe('322c92d3375746c5d5aef8274be29d5fdb1f5289ab72da07ae0704177491aa9b');
  });
});
