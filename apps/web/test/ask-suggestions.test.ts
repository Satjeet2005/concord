// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUGGESTIONS } from '../app/features/ask/suggestions';

const tools = readFileSync(new URL('../../api/src/ask/tools.ts', import.meta.url), 'utf8');

describe('Ask example questions', () => {
  it('each one maps to a tool the backend defines', () => {
    expect(SUGGESTIONS.length).toBeGreaterThanOrEqual(2);
    for (const s of SUGGESTIONS) expect(tools).toMatch(new RegExp(`\\b${s.tool}: tool\\(`));
  });
  it('no chip asks for a draft: Ask is read-only', () => {
    for (const s of SUGGESTIONS) expect(s.text).not.toMatch(/draft|write|send|email/i);
  });
  it('the questions are distinct', () => {
    expect(new Set(SUGGESTIONS.map((s) => s.text)).size).toBe(SUGGESTIONS.length);
  });
});
