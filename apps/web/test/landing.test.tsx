import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { checkGstin } from '@concord/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { IndexOverlay } from '../app/features/landing/IndexOverlay';
import { LandingPage } from '../app/features/landing/LandingPage';
import trace from '../app/features/landing/landing-trace.json';
import { SCREENS } from '../app/features/landing/screens';
import { pct, splitLabel, stats } from '../app/features/landing/stats';
import { SessionProvider } from '../app/lib/session';
import { axeViolations } from './axe';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

function mem(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}
function renderAt(ui: React.ReactElement) {
  const router = createMemoryRouter(
    [
      { path: '/', element: ui },
      { path: '/live', element: <h1>live page</h1> },
      { path: '/queue', element: <h1>queue page</h1> },
      { path: '/drop', element: <h1>drop page</h1> },
    ],
    { initialEntries: ['/'] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem()}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}

function reduceMotion(on: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: on && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}
beforeEach(() => {
  reduceMotion(false);
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(() => vi.unstubAllGlobals());

describe('numbers come from landing-stats.json', () => {
  it('the eval block equals evals/baseline/dev.json', () => {
    const b = JSON.parse(read('../../../evals/baseline/dev.json')) as {
      invoices: number;
      metrics: Record<string, number>;
      counts: Record<string, number>;
    };
    expect(stats.invoices).toBe(b.invoices);
    expect(stats.falseApprovals).toBe(b.counts.false_approvals);
    expect(stats.metrics.exceptionRecall).toBe(b.metrics.exception_recall);
    expect(stats.split).toBe('dev');
  });

  it('the held-out block equals the committed T-26b report, not the post-fix re-score', () => {
    const dir = '../../../docs/evals/t26b/';
    const r = JSON.parse(read(`${dir}20261229T083549Z_7c5eb43.json`)) as {
      split: string;
      metrics: { invoices: number; false_approval_cases: unknown[] };
    };
    expect(r.split).toBe('test');
    expect(stats.heldOut.source).toBe('docs/evals/t26b/20261229T083549Z_7c5eb43.json');
    expect(stats.heldOut.invoices).toBe(r.metrics.invoices);
    expect(stats.heldOut.falseApprovals).toBe(r.metrics.false_approval_cases.length);
  });

  it('the eval hotspot callout states the held-out result from the stats, with no recall claim', () => {
    renderAt(<LandingPage />);
    const text = `${stats.heldOut.falseApprovals} false approvals · ${stats.heldOut.invoices} held-out invoices`;
    expect(text).toBe('0 false approvals · 109 held-out invoices');
    const callout = document.getElementById('hotspot-evals') as HTMLElement;
    expect(callout.textContent).toContain(text);
    expect(callout.textContent).not.toMatch(/recall|%|dev split|Gates pass/i);
    expect(screen.queryByText(/dev split, 160 invoices/)).toBeNull();
  });

  it('the line under the CTA is formatted from landing-stats.json; the old card is gone', () => {
    renderAt(<LandingPage />);
    // "Under a minute" is printed only while the replay median in the JSON supports it.
    expect(stats.timing?.replayP50Seconds).toBeLessThan(60);
    const line = screen.getByText(
      `No sign-up · ${stats.sample?.files} sample PDFs · runs in under a minute`,
    );
    expect(line.className).toMatch(/font-mono/);
    expect(line.className).toMatch(/text-ink-muted/);
    expect(line.getAttribute('title')).toMatch(/free tier/);
    expect(screen.queryByText(/Concord's routing/)).toBeNull();
    expect(screen.queryByText(/correct/)).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('no component carries a literal metric or the removed prototype figures', () => {
    const dir = `${process.cwd()}/app/features/landing/`;
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && f !== 'stats.ts');
    const banned = [
      /14m/,
      /18s/,
      /2\.1s/,
      /96\.4/,
      /50-case/,
      /1,84,250/,
      /48 invoices/,
      /v2\.4/,
      /KSS-/,
      /PO-7731/,
      /GRN-552/,
      /27AABCU9603R1ZM/,
      /(?<![-\d.[_])\d+(\.\d+)?%/, // a percentage written in source rather than formatted from the stats
    ];
    for (const f of files) {
      const src = readFileSync(`${dir}${f}`, 'utf8')
        .split('\n')
        .filter((l) => !l.trim().startsWith('*') && !l.trim().startsWith('//'))
        .join('\n');
      for (const re of banned) expect(src, `${f} matches ${re}`).not.toMatch(re);
    }
  });

  it('pct never rounds a figure up past what it is', () => {
    expect(pct(0.9984977)).toBe('99.8%');
    expect(pct(1)).toBe('100%');
    expect(pct(0.99375)).toBe('99.3%');
  });

  it('removed decoration stays removed: eyebrow, version pill, nav modals, status pills, motion toggle', () => {
    renderAt(<LandingPage />);
    const v = (JSON.parse(read('../package.json')) as { version: string }).version;
    expect(screen.queryByText(`v${v}`)).toBeNull();
    expect(screen.queryByText(/AI three-way match/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Eval gate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Architecture' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Turn motion/ })).toBeNull();
    expect(
      screen.queryByText(`${stats.falseApprovals} false approvals · ${splitLabel()}`),
    ).toBeNull();
    expect(screen.queryByText(new RegExp(`· ${splitLabel()}$`))).toBeNull();
  });
});

describe('headline, ledger rule and measured line', () => {
  it('uses the headline and the lead and support lines', () => {
    renderAt(<LandingPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Proving every rupee,line by line.',
    );
    expect(screen.getByText('Three-way matching for Indian accounts payable.')).toBeTruthy();
    expect(
      screen.getByText(/^The model reads every PO, goods receipt and GST invoice\./),
    ).toBeTruthy();
    expect(screen.queryByText(/in seconds/)).toBeNull();
  });
  it('the ledger rule and check are decorative and span only "line by line"', () => {
    renderAt(<LandingPage />);
    const rule = document.querySelector('.ledger-rule') as HTMLElement;
    expect(rule.getAttribute('aria-hidden')).toBe('true');
    expect(rule.parentElement?.textContent).toBe('line by line');
    expect(rule.className).toContain('bg-hatch-emerald');
    expect(document.querySelector('.ledger-check')?.getAttribute('aria-hidden')).toBe('true');
  });
  it('under reduced motion nothing carries animation: no motion class, no inline animation', () => {
    reduceMotion(true);
    const { container } = renderAt(<LandingPage />);
    expect(document.querySelector('.motion-on')).toBeNull();
    for (const el of container.querySelectorAll<HTMLElement>('*')) {
      expect(el.getAttribute('style') ?? '').not.toMatch(/animation|transition/);
    }
    // the rule is rendered, just static
    expect(document.querySelector('.ledger-rule')).toBeTruthy();
  });
  it('the animations exist only under .motion-on', () => {
    const css = read('../app/styles/app.css');
    expect(css).toMatch(/\.motion-on \.ledger-rule \{\s*animation:/);
    expect(css).toMatch(/\.motion-on \.landing-reveal \{\s*animation:/);
    expect(css).not.toMatch(/^\.ledger-rule \{/m);
  });
});

describe('the trace case is real and valid', () => {
  it('the supplier GSTIN passes core', () => {
    expect(checkGstin(trace.gstin).valid).toBe(true);
  });
  it('trace mode shows that case, not the prototype one', async () => {
    renderAt(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: /How matching works/ }));
    expect(await screen.findByText(trace.po.number)).toBeTruthy();
    expect(screen.getByText(trace.grn.number)).toBeTruthy();
    expect(screen.getByText(trace.invoice.number)).toBeTruthy();
    expect(screen.getByText(`GSTIN ${trace.gstin}`)).toBeTruthy();
  });
  const open = async () => {
    renderAt(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: /How matching works/ }));
    await screen.findByRole('button', { name: '← Back' });
  };
  const inTrace = () => screen.queryByRole('button', { name: '← Back' }) !== null;
  it('Esc returns to the hero', async () => {
    await open();
    expect(inTrace()).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(inTrace()).toBe(false);
  });
  it('Back returns to the hero', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(inTrace()).toBe(false);
  });
  it('the logo returns to the hero', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /Concord/ }));
    expect(inTrace()).toBe(false);
  });
  it('the removed entries stay removed: switcher and the trace button', () => {
    renderAt(<LandingPage />);
    expect(screen.queryByRole('button', { name: '3-Way Trace' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Overview' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Inspect 3-way trace/ })).toBeNull();
  });
});

describe('the index lists exactly the app routes', () => {
  it('SCREENS equals the parameter-free routes in routes.ts (minus the landing and dev gallery)', () => {
    const src = read('../app/routes.ts');
    const routes = [...src.matchAll(/route\('([^']+)'/g)]
      .map((m) => m[1] as string)
      .filter((p) => !p.includes(':') && !p.startsWith('dev/'))
      .map((p) => `/${p}`)
      .sort();
    expect(SCREENS.map((s) => s.path).sort()).toEqual(routes);
  });
  it('has no Impact-style placeholder rows beyond those routes, and numbers 1 to N', () => {
    renderAt(<IndexOverlay open onClose={() => {}} />);
    const rows = within(screen.getByRole('dialog')).getAllByRole('listitem');
    expect(rows).toHaveLength(SCREENS.length);
    expect(
      screen.getByText(`Press 1 to ${SCREENS.length} to jump directly to a screen`),
    ).toBeTruthy();
  });
  it('a number key jumps to that screen', async () => {
    renderAt(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the screen index' }));
    fireEvent.keyDown(document, { key: '3' });
    await screen.findByRole('heading', { name: 'queue page' });
  });
});

describe('Run the sample batch', () => {
  it('calls the sample endpoint, then goes to Live', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${new URL(u).pathname}`);
      return Response.json({ batchId: 'bat_1', visitorToken: 'vis_t' }, { status: 201 });
    });
    renderAt(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: /Run the sample batch/ }));
    await screen.findByRole('heading', { name: 'live page' });
    expect(calls).toEqual(['POST /v1/batches/sample']);
  });

  it('shows the server message when the daily cap is reached', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json(
        {
          type: 'about:blank',
          title: 'Limited',
          status: 429,
          code: 'RATE_LIMITED',
          detail: 'The sample batch has reached its daily limit; try again tomorrow.',
        },
        { status: 429, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    renderAt(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: /Run the sample batch/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/daily limit/);
  });

  it('Enter does nothing unless the button has focus', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ batchId: 'b', workflowId: 'w', files: 1 }));
    vi.stubGlobal('fetch', fetchSpy);
    renderAt(<LandingPage />);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    fireEvent.keyDown(document, { key: 'Enter' });
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('motion', () => {
  it('runs the canvas and the cursor by default', () => {
    renderAt(<LandingPage />);
    expect(screen.getByTestId('atmosphere')).toBeTruthy();
    expect(screen.getByTestId('cursor')).toBeTruthy();
  });
  it('prefers-reduced-motion removes the canvas, the cursor and the motion classes', () => {
    reduceMotion(true);
    renderAt(<LandingPage />);
    expect(screen.queryByTestId('atmosphere')).toBeNull();
    expect(screen.queryByTestId('cursor')).toBeNull();
    expect(document.querySelector('.motion-on')).toBeNull();
  });
  it('trace mode locks the match without a pointer when motion is off', async () => {
    reduceMotion(true);
    renderAt(<LandingPage />);
    fireEvent.click(screen.getByRole('button', { name: /How matching works/ }));
    expect(await screen.findByText(/3-way match locked/)).toBeTruthy();
  });
  it('the animation loop stops while the tab is hidden', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    renderAt(<LandingPage />);
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {});
    expect(raf).not.toHaveBeenCalled();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });
});

describe('modals and accessibility', () => {
  it('the hotspots are hover and focus callouts: no buttons, each described by its callout', () => {
    renderAt(<LandingPage />);
    const hotspots = screen.getByLabelText('Highlights');
    expect(within(hotspots).queryAllByRole('button')).toHaveLength(0);
    expect(within(hotspots).queryAllByRole('link')).toHaveLength(0);
    const spots = within(hotspots).getAllByRole('group');
    expect(spots.map((s) => s.getAttribute('aria-label'))).toEqual([
      '3-way match',
      'How a rupee is checked',
      'Eval gate',
    ]);
    for (const s of spots) {
      expect(s.getAttribute('tabindex')).toBe('0');
      const callout = document.getElementById(s.getAttribute('aria-describedby') ?? '');
      expect(callout?.textContent?.length).toBeGreaterThan(10);
    }
    expect(screen.getByText('Integer paise, never a float')).toBeTruthy();
  });
  it('keeps the Assay attribution', () => {
    renderAt(<LandingPage />);
    expect(screen.getByText('Inspired by Assay')).toBeTruthy();
  });
  it('has no axe violations', async () => {
    renderAt(<LandingPage />);
    expect(await axeViolations()).toEqual([]);
  });
  it('below md the nav link is hidden (trace mode is desktop only)', () => {
    renderAt(<LandingPage />);
    expect(screen.getByRole('button', { name: /How matching works/ }).className).toMatch(
      /hidden[^"]*md:inline-block/,
    );
  });
  it('the primary button is flat: ink fill, no glow, no keycap, no magnetic pull', () => {
    renderAt(<LandingPage />);
    const b = screen.getByRole('button', { name: /Run the sample batch/ });
    expect(b.className).toMatch(/\bbg-ink\b/);
    expect(b.className).toMatch(/\bh-12\b/);
    expect(b.className).not.toMatch(/shadow-cta|bg-action-cta/);
    expect(b.textContent).not.toMatch(/↵/);
  });
  it('the footer keeps only PO · GRN · GST / ©2026 and the attribution', () => {
    renderAt(<LandingPage />);
    const f = document.querySelector('footer') as HTMLElement;
    expect(f.querySelectorAll('button').length).toBe(0);
    expect(f.textContent).toContain('PO · GRN · GST');
    expect(f.textContent).toContain('©2026');
  });
});

describe('backdrop assets', () => {
  const dir = `${process.cwd()}/app/assets/landing/`;
  it('AVIF is at most 120 KB and WebP at most 180 KB, at 1344 and 720', () => {
    const sizes = Object.fromEntries(readdirSync(dir).map((f) => [f, statSync(`${dir}${f}`).size]));
    for (const w of [1344, 720]) {
      expect(sizes[`stage-${w}.avif`]).toBeLessThanOrEqual(120 * 1024);
      expect(sizes[`stage-${w}.webp`]).toBeLessThanOrEqual(180 * 1024);
    }
    expect(readdirSync(dir).some((f) => f.endsWith('.png'))).toBe(false);
    expect(readdirSync(dir).some((f) => f.includes('2560'))).toBe(false); // no upscaled variant
  });
});

void waitFor;

describe('hotspots do nothing on click; the demo dialog is gone', () => {
  it('clicking a hotspot starts nothing and opens nothing', async () => {
    const fetched = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetched);
    renderAt(<LandingPage />);
    for (const s of within(screen.getByLabelText('Highlights')).getAllByRole('group')) {
      fireEvent.click(s);
      fireEvent.click(s.firstElementChild as Element);
      fireEvent.keyDown(s, { key: 'Enter' });
      fireEvent.keyDown(s, { key: ' ' });
    }
    await act(async () => {});
    expect(fetched).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByText('live page')).toBeNull();
  });

  it('nothing on the page offers the old dialog or its copy', () => {
    renderAt(<LandingPage />);
    expect(screen.queryByRole('button', { name: /Live demo/ })).toBeNull();
    expect(screen.queryByText(/Or drop your own PDFs/)).toBeNull();
    expect(screen.queryByText(/Loading the sample batch|Load sample batch/)).toBeNull();
    expect(screen.queryByText(/All of it is synthetic/)).toBeNull();
  });

  it('the component and its copy are deleted from the source', () => {
    expect(existsSync(new URL('../app/features/landing/InfoModal.tsx', import.meta.url))).toBe(
      false,
    );
  });
});
