import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { fixtureDetail, fixtureItems, resetFixtures } from '../app/data/fixtures';
import { ExceptionCard } from '../app/features/issues/ExceptionCard';
import { factValue } from '../app/features/issues/facts';
import { IssuesPage } from '../app/features/issues/IssuesPage';
import { CODE_LABEL } from '../app/lib/codes';
import { SessionProvider } from '../app/lib/session';
import { EXCEPTION_CODES, type ExceptionDetail, type Role } from '../app/lib/types';
import { axeViolations } from './axe';

function mem(role: Role): Storage {
  const m = new Map<string, string>([
    ['concord.session.v1', JSON.stringify({ role, tokens: { [role]: 't' } })],
  ]);
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}
function renderIssues(role: Role = 'cfo', path = '/issues') {
  const router = createMemoryRouter(
    [
      {
        path: '/issues',
        element: (
          <main>
            <IssuesPage />
          </main>
        ),
      },
      { path: '/queue/:id', element: <h1>review</h1> },
    ],
    { initialEntries: [path] },
  );
  return render(
    <ToastProvider>
      <SessionProvider baseUrl="http://api.test" storage={mem(role)}>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>,
  );
}
beforeEach(() => resetFixtures());

const item = fixtureItems()[0] as ReturnType<typeof fixtureItems>[number];
const base = (
  code: ExceptionDetail['code'],
  facts: ExceptionDetail['facts'] = {},
): ExceptionDetail => ({
  id: `ex_${code}`,
  code,
  severity: 'review',
  subject: `Subject of ${code}`,
  amountAtRiskPaise: 12_345,
  facts,
  explanation: 'Because.',
  suggestedAction: 'hold',
  citations: [{ kind: 'clause', clauseId: 'AP-1.1' }],
  status: 'open',
  verified: true,
});

describe('ExceptionCard renders all 15 codes', () => {
  it.each(EXCEPTION_CODES)('%s: label, subject, amount at risk, explanation, citation', (code) => {
    render(<ExceptionCard exception={base(code)} item={item} original={null} />);
    const card = screen.getByRole('article');
    expect(within(card).getByText(CODE_LABEL[code] as string)).toBeTruthy();
    expect(within(card).getByText(`Subject of ${code}`)).toBeTruthy();
    expect(within(card).getByText('₹123.45')).toBeTruthy();
    expect(within(card).getByText('Because.')).toBeTruthy();
    expect(within(card).getByText('AP-1.1')).toBeTruthy();
  });

  it('an unverified explanation says so in words, not only colour', () => {
    render(
      <ExceptionCard
        exception={{ ...base('AGENT_UNVERIFIED'), verified: false }}
        item={item}
        original={null}
      />,
    );
    expect(screen.getByText(/Unverified: read with care/)).toBeTruthy();
  });

  it('PRICE_VARIANCE draws the PO price against the invoice price', () => {
    render(
      <ExceptionCard
        exception={base('PRICE_VARIANCE', {
          invoicePricePaise: 7891,
          poPricePaise: 7600,
          qtyMilli: 33000,
          tolerancePct: 2,
        })}
        item={item}
        original={null}
      />,
    );
    expect(screen.getByRole('figure').getAttribute('aria-label')).toBe(
      'PO price ₹76.00, Invoice price ₹78.91',
    );
    expect(screen.getByText('Tolerance').nextSibling?.textContent).toBe('2%');
  });

  it('QTY_OVER_RECEIVED shows accepted against billed including earlier billing', () => {
    render(
      <ExceptionCard
        exception={base('QTY_OVER_RECEIVED', {
          poLineNo: 3,
          billedToDateMilli: 2000,
          qtyMilli: 17000,
          acceptedMilli: 14000,
        })}
        item={item}
        original={null}
      />,
    );
    expect(screen.getByRole('figure').getAttribute('aria-label')).toMatch(
      /Accepted at receipt 14, billed with this invoice 19/,
    );
  });

  it('DUPLICATE_INVOICE compares against the earlier invoice, and says when it is missing', () => {
    const other = fixtureItems()[1] as typeof item;
    const { unmount } = render(
      <ExceptionCard
        exception={base('DUPLICATE_INVOICE', { duplicateOf: other.id, rule: 'NUMBER' })}
        item={item}
        original={other}
      />,
    );
    expect(
      screen.getByRole('table', { name: 'This invoice against the earlier one' }),
    ).toBeTruthy();
    unmount();
    render(
      <ExceptionCard
        exception={base('DUPLICATE_INVOICE', { duplicateOf: 'gone', rule: 'NUMBER' })}
        item={item}
        original={null}
      />,
    );
    expect(screen.getByText(/earlier invoice is not in this batch/)).toBeTruthy();
  });

  it('GSTIN_INVALID and BANK_CHANGED use the blocked style', () => {
    for (const code of ['GSTIN_INVALID', 'BANK_CHANGED'] as const) {
      const { unmount } = render(
        <ExceptionCard exception={base(code)} item={item} original={null} />,
      );
      expect(screen.getByRole('article').className).toContain('border-blocked-border');
      unmount();
    }
    render(<ExceptionCard exception={base('NO_PO')} item={item} original={null} />);
    expect(screen.getByRole('article').className).not.toContain('border-blocked-border');
  });

  it('formats facts by their unit suffix, with no float maths', () => {
    expect(factValue('maxGapPaise', 6362)).toBe('₹63.62');
    expect(factValue('rateBp', 1800)).toBe('18%');
    expect(factValue('reason', 'CHECK_DIGIT')).toBe('check digit');
  });
});

describe('Issues page (fixtures)', () => {
  it('lists the invoices needing a decision, biggest amount at risk first, and shows the first one', async () => {
    renderIssues();
    const rail = await screen.findByRole('navigation', { name: 'Invoices with issues' });
    const buttons = within(rail).getAllByRole('button');
    const expected = fixtureItems().filter((i) =>
      ['exception', 'failed', 'on_hold'].includes(i.status),
    );
    expect(buttons.length).toBe(expected.length);
    expect(buttons[0]?.getAttribute('aria-current')).toBe('true');
    expect((await screen.findAllByRole('article')).length).toBeGreaterThan(0);
  });

  it('S skips to the next invoice without deciding', async () => {
    renderIssues();
    const rail = await screen.findByRole('navigation', { name: 'Invoices with issues' });
    // Wait for the first invoice's detail: S is only bound once the page has loaded it.
    await screen.findByRole('region', { name: 'Decision' });
    const first = within(rail).getAllByRole('button')[0]?.textContent;
    fireEvent.keyDown(document.body, { key: 's' });
    await waitFor(() =>
      expect(within(rail).getAllByRole('button')[1]?.getAttribute('aria-current')).toBe('true'),
    );
    expect(within(rail).getAllByRole('button')[0]?.textContent).toBe(first);
    expect(fixtureItems().filter((i) => i.status === 'rejected')).toHaveLength(0);
  });

  it('Reject needs a reason, then rejects and moves on', async () => {
    renderIssues();
    await screen.findByRole('navigation', { name: 'Invoices with issues' });
    await screen.findByRole('region', { name: 'Decision' });
    await screen.findAllByRole('article');
    fireEvent.keyDown(document.body, { key: 'r' });
    const dialog = await screen.findByRole('dialog', { name: 'Reject this invoice?' });
    const reject = within(dialog).getByRole('button', { name: 'Reject' }) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'Duplicate of INV-1' },
    });
    fireEvent.click(reject);
    await waitFor(() =>
      expect(fixtureItems().filter((i) => i.status === 'rejected')).toHaveLength(1),
    );
  });

  it('Approve as billed is disabled when the role is below requiredRole', async () => {
    renderIssues('clerk');
    await screen.findByRole('navigation', { name: 'Invoices with issues' });
    const top = fixtureItems()
      .filter((i) => ['exception', 'failed', 'on_hold'].includes(i.status))
      .sort((a, b) => b.amountAtRiskPaise - a.amountAtRiskPaise)[0];
    expect(top?.requiredRole).not.toBe('clerk');
    expect(
      (screen.getByRole('radio', { name: /^Approve (as billed|and waive)/ }) as HTMLInputElement)
        .disabled,
    ).toBe(true);
  });

  it('a clerk can hold a CFO-tier invoice, while Reject and Approve stay off', async () => {
    renderIssues('clerk');
    await screen.findByRole('navigation', { name: 'Invoices with issues' });
    await screen.findByRole('region', { name: 'Decision' });
    const top = fixtureItems()
      .filter((i) => ['exception', 'failed', 'on_hold'].includes(i.status))
      .sort((a, b) => b.amountAtRiskPaise - a.amountAtRiskPaise)[0];
    expect(top?.requiredRole).not.toBe('clerk');
    expect((screen.getByRole('radio', { name: /^Hold/ }) as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByRole('radio', { name: /Reject/ }) as HTMLInputElement).disabled).toBe(true);
    // Confirm stays off until a card is picked.
    expect((screen.getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('radio', { name: /^Hold/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    const dlg = await screen.findByRole('dialog', { name: 'Hold this invoice?' });
    fireEvent.change(within(dlg).getByLabelText('Reason'), {
      target: { value: 'Stopping payment' },
    });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Hold' }));
    await waitFor(() =>
      expect(fixtureItems().find((i) => i.id === top?.id)?.status).toBe('on_hold'),
    );
  });

  it('has no axe violations', async () => {
    renderIssues();
    await screen.findAllByRole('article');
    expect(await axeViolations()).toEqual([]);
  });
});

describe('every exception on an invoice is shown, blocking first', () => {
  it('sortExceptions: open before settled, block before review, stable otherwise', async () => {
    const { sortExceptions } = await import('../app/features/issues/facts');
    const xs = [
      { id: 'a', status: 'waived', severity: 'block' },
      { id: 'b', status: 'open', severity: 'review' },
      { id: 'c', status: 'open', severity: 'block' },
      { id: 'd', status: 'open', severity: 'review' },
    ];
    expect(sortExceptions(xs).map((x) => x.id)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('an invoice with two or more open exceptions renders one card per exception, blocking first', async () => {
    const multi = fixtureItems().find((i) => {
      const d = fixtureDetail(i.id);
      const open = d?.exceptions.filter((e) => e.status === 'open') ?? [];
      return (
        i.status === 'exception' &&
        open.length >= 2 &&
        open.some((e) => e.severity === 'block') &&
        open.some((e) => e.severity === 'review')
      );
    });
    if (!multi)
      throw new Error('the dev split has no invoice with a blocking and a review exception');
    const d = fixtureDetail(multi.id);
    const open = d?.exceptions.filter((e) => e.status === 'open') ?? [];
    renderIssues('cfo', `/issues?invoice=${encodeURIComponent(multi.id)}`);
    await screen.findByRole('region', { name: 'Decision' });
    const cards = await screen.findAllByRole('article');
    expect(cards).toHaveLength(d?.exceptions.length ?? 0);
    expect(screen.getByText(new RegExp(`${open.length} open exceptions`))).toBeTruthy();
    // blocking cards come first
    const blockIdx = cards.map((c) => /Blocks approval/.test(c.textContent ?? ''));
    expect(blockIdx.indexOf(false)).toBeGreaterThanOrEqual(blockIdx.lastIndexOf(true));
    for (const e of open)
      expect(
        screen.getByRole('article', {
          name: new RegExp(e.subject.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
        }),
      ).toBeTruthy();
  });
});
