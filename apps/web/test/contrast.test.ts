// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../app/lib/contrast';

const css = readFileSync(new URL('../app/styles/app.css', import.meta.url), 'utf8');
const theme = css.slice(css.indexOf('@theme'));

function token(name: string): string {
  const m = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(theme);
  if (!m?.[1]) throw new Error(`token --color-${name} is not a 6-digit hex in @theme`);
  return m[1];
}

/** Every text-on-background pair the components use. Text must reach 4.5:1 (WCAG AA, small text). */
const TEXT_PAIRS: [text: string, bg: string][] = [
  ['ink', 'surface'],
  ['ink-body', 'surface'],
  ['ink-secondary', 'stage'], // headline line 1 over the landing backdrop
  ['ink', 'stage'],
  ['ink-body', 'canvas'],
  ['ink', 'canvas'],
  ['ink', 'tray'],
  ['ink', 'proven-block'],
  ['ink', 'variance'],
  ['ink', 'badge-idle'],
  ['ink-secondary', 'surface'],
  ['ink-secondary', 'canvas'],
  ['ink-secondary', 'tray'],
  ['ink-muted', 'surface'],
  ['ink-muted', 'canvas'],
  ['ink-muted', 'tray'],
  ['ink-muted', 'footer-wash'],
  ['ink-muted', 'surface-subtle'],
  ['ink-secondary', 'muted-pill'],
  ['ink-inverse', 'ink'],
  ['ink-inverse', 'brand-dark'],
  ['ink-inverse', 'action-cta'],
  ['ink-inverse', 'action-cta-hover'],
  ['ink-inverse', 'blocked-ink'],
  ['proven-ink', 'proven-wash'],
  ['proven-ink', 'surface'],
  ['variance-ink', 'variance-wash'],
  ['variance-ink', 'pending-row'],
  ['variance-ink', 'surface'],
  ['action-ink', 'action-wash'],
  ['action-ink', 'surface'],
  ['action-ink', 'surface-selected'],
  ['blocked-ink', 'blocked-wash'],
  ['blocked-ink', 'surface'],
];

/**
 * Colours that must never carry text (below 4.5:1 on white). Icons and marks in these colours always
 * come with a word, so they are not the only signal. Those that stand for a meaningful graphic keep 3:1.
 */
const NON_TEXT = ['ink-faint', 'proven', 'check-green', 'variance', 'action'];
const GRAPHIC = ['ink-faint', 'proven', 'action'];

describe('token contrast', () => {
  for (const [text, bg] of TEXT_PAIRS) {
    it(`${text} on ${bg} is at least 4.5:1`, () => {
      expect(contrastRatio(token(text), token(bg))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('fill-only colours stay out of the text pair list', () => {
    for (const [text] of TEXT_PAIRS) expect(NON_TEXT).not.toContain(text);
  });

  it.each(GRAPHIC)('%s reaches 3:1 on white so it works as an icon or fill', (name) => {
    expect(contrastRatio(token(name), token('surface'))).toBeGreaterThanOrEqual(3);
  });
});
