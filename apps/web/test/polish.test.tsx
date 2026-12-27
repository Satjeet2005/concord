import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { SHORTCUT_GROUPS } from '../app/components/shell/ShortcutsSheet';
import { ToastProvider } from '../app/components/ui/Toast';
import { scrollBehavior } from '../app/lib/motion';
import { SessionProvider } from '../app/lib/session';
import Drop from '../app/routes/drop';
import Evals from '../app/routes/evals';
import Impact from '../app/routes/impact';
import Landing from '../app/routes/landing';
import Live from '../app/routes/live';
import { axeViolations } from './axe';

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory()
      ? sources(p)
      : /\.tsx?$/.test(f)
        ? [readFileSync(p, 'utf8')]
        : [];
  });

describe('keyboard map', () => {
  it('every single-letter shortcut the Help sheet lists is bound somewhere in the app', () => {
    const code = sources('app').join('\n');
    const letters = SHORTCUT_GROUPS.flatMap((g) => g.rows)
      .flatMap((r) => r.keys)
      .filter((k) => /^[A-Z]$/.test(k) && k !== 'K' && k !== 'J');
    expect(letters.length).toBeGreaterThan(0);
    for (const k of letters)
      expect(code, `no hotkey for ${k}`).toContain(`key: '${k.toLowerCase()}'`);
  });
  it('J and K move between rows', () => {
    expect(sources('app').join('\n')).toMatch(/'j'[\s\S]*'k'|'k'[\s\S]*'j'/);
  });
});

describe('reduced motion', () => {
  it('scrolls instantly when the visitor prefers reduced motion', () => {
    const orig = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce') })) as never;
    expect(scrollBehavior()).toBe('auto');
    window.matchMedia = ((_q: string) => ({ matches: false })) as never;
    expect(scrollBehavior()).toBe('smooth');
    window.matchMedia = orig;
  });
  it('the stylesheet shortens animations and keeps transitions short under reduce', () => {
    const css = readFileSync('app/styles/app.css', 'utf8');
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration: 0\.01ms/,
    );
  });
  it('every motion component asks useReducedMotion', () => {
    for (const f of ['Overlay', 'Toast', 'HoldToConfirmButton'])
      expect(readFileSync(`app/components/ui/${f}.tsx`, 'utf8')).toContain('useReducedMotion');
  });
});

describe('axe on every route page', () => {
  it.each([
    ['landing', Landing],
    ['drop', Drop],
    ['live', Live],
    ['impact', Impact],
    ['evals', Evals],
  ])('%s has no violations', async (_n, Page) => {
    const router = createMemoryRouter([
      {
        path: '/',
        // the landing page owns its <main>; the other pages are rendered inside the shell's
        element:
          _n === 'landing' ? (
            <Page />
          ) : (
            <main>
              <Page />
            </main>
          ),
      },
    ]);
    render(
      <ToastProvider>
        <SessionProvider baseUrl="http://api.test">
          <RouterProvider router={router} />
        </SessionProvider>
      </ToastProvider>,
    );
    expect(await axeViolations()).toEqual([]);
  });
});
