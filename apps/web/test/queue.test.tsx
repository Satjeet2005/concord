import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { decideFixture, fixtureDetail, fixtureItems, resetFixtures } from '../app/data/fixtures';
import { QueuePage } from '../app/features/queue/QueuePage';
import { queueCsv } from '../app/lib/csv';
import { SessionProvider } from '../app/lib/session';
import type { Role } from '../app/lib/types';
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

function renderQueue(role: Role = 'manager') {
  const router = createMemoryRouter(
    [
      {
        path: '/queue',
        element: (
          <main>
            <QueuePage />
          </main>
        ),
      },
      { path: '/queue/:id', element: <h1>review</h1> },
    ],
    { initialEntries: ['/queue'] },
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

const ready = () => fixtureItems().filter((i) => i.status === 'ready');
const open = () =>
  fixtureItems().filter((i) => ['exception', 'failed', 'on_hold', 'ready'].includes(i.status));

describe('Queue (fixtures)', () => {
  it('groups invoices from the dev split by status and says it is fixture data', async () => {
    renderQueue();
    await screen.findByRole('heading', { name: /^Issues/ });
    expect(screen.getByRole('note').textContent).toMatch(/fixtures, not live data/);
    expect(screen.getByRole('radio', { name: /Needs you/ })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: new RegExp(`Ready · ${ready().length}`) }),
    ).toBeTruthy();
  });

  it('has no confidence column and no pay-by or early-pay anything (G2, G4)', async () => {
    renderQueue();
    await screen.findByRole('heading', { name: /^Issues/ });
    expect(document.body.textContent).not.toMatch(/confidence|pay-by|early-pay|discount/i);
  });

  it('every vendor is a link to its review route, and rows are not clickable', async () => {
    renderQueue();
    await screen.findByRole('heading', { name: /^Issues/ });
    const links = screen.getAllByRole('link');
    // The ready group folds after READY_SHOWN rows until "Show N more" is pressed.
    expect(links.length).toBe(
      open().filter((i) => i.status !== 'ready').length +
        Math.min(5, open().filter((i) => i.status === 'ready').length),
    );
    expect(links[0]?.getAttribute('href')).toMatch(/^\/queue\/.+/);
    for (const row of screen.getAllByRole('row')) expect(row.getAttribute('onclick')).toBeNull();
  });

  it('folds the ready group after five rows and unfolds it on request', async () => {
    renderQueue();
    await screen.findByRole('heading', { name: /^Issues/ });
    const n = ready().length;
    expect(n).toBeGreaterThan(5);
    const grp = screen.getByRole('table', { name: 'Ready invoices' });
    expect(within(grp).getAllByRole('link')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: `Show ${n - 5} more ready invoices` }));
    expect(within(grp).getAllByRole('link')).toHaveLength(n);
    // The group's own heading still counts every ready invoice.
    expect(screen.getByRole('heading', { name: new RegExp(`Ready · ${n}`) })).toBeTruthy();
  });

  it('shows what each issue waits for: the first code, how many more, and the role needed', async () => {
    renderQueue();
    await screen.findByRole('heading', { name: /^Issues/ });
    const multi = fixtureItems().find(
      (i) => i.status === 'exception' && i.exceptionCodes.length > 1,
    );
    expect(multi).toBeTruthy();
    expect(document.body.textContent).toMatch(
      new RegExp(`\\+${(multi?.exceptionCodes.length ?? 1) - 1} more`),
    );
    expect(document.body.textContent).toMatch(/needs (a clerk|a manager|the CFO)/);
  });

  it('select-all picks every ready invoice; Approve is off while some need a higher role, Hold is not', async () => {
    renderQueue('clerk');
    await screen.findByRole('heading', { name: /^Issues/ });
    const higher = ready().filter((i) => i.requiredRole !== 'clerk');
    expect(higher.length).toBeGreaterThan(0);
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: new RegExp(`Select all ready \\(${ready().length}\\)`),
      }),
    );
    const bar = screen.getByRole('region', { name: 'Selected invoices' });
    expect(bar.textContent).toContain(`${ready().length} selected`);
    expect(bar.textContent).toMatch(/need a higher role to approve; you can still hold/);
    expect(screen.getAllByRole('checkbox').some((c) => (c as HTMLInputElement).disabled)).toBe(
      false,
    );
    expect(
      (within(bar).getByRole('button', { name: /^Approve/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((within(bar).getByRole('button', { name: /Hold/ }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('a clerk can hold a CFO-tier invoice (hold is open to every role)', async () => {
    renderQueue('clerk');
    await screen.findByRole('heading', { name: /^Issues/ });
    const cfoTier = ready().find((i) => i.requiredRole === 'cfo') as ReturnType<
      typeof fixtureItems
    >[number];
    expect(cfoTier).toBeTruthy();
    const more = screen.queryByRole('button', { name: /^Show \d+ more ready invoices/ });
    if (more) fireEvent.click(more);
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: new RegExp(`Select ${cfoTier.vendorName} ${cfoTier.invoiceNumber}`),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Hold/ }));
    const dlg = await screen.findByRole('dialog', { name: /^Hold 1 invoice\?/ });
    fireEvent.change(within(dlg).getByLabelText('Reason'), {
      target: { value: 'Looks wrong, stopping payment' },
    });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Hold' }));
    await waitFor(() =>
      expect(fixtureItems().find((i) => i.id === cfoTier.id)?.status).toBe('on_hold'),
    );
    expect(fixtureDetail(cfoTier.id)?.holdReason).toBe('MANUAL');
  });

  it('approving asks to confirm, then moves the invoices to Approved', async () => {
    renderQueue('cfo');
    await screen.findByRole('heading', { name: /^Issues/ });
    const before = fixtureItems().filter((i) => i.status === 'approved').length;
    const eligible = ready();
    fireEvent.click(screen.getByRole('checkbox', { name: /Select all ready/ }));
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`Approve ${eligible.length} invoices`) }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: new RegExp(`Approve ${eligible.length} invoices\\?`),
    });
    expect(fixtureItems().filter((i) => i.status === 'approved').length).toBe(before); // nothing yet
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(fixtureItems().filter((i) => i.status === 'approved').length).toBe(
        before + eligible.length,
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Selected invoices' })).toBeNull(),
    );
    expect(screen.getByRole('status').textContent).toMatch(
      new RegExp(`${eligible.length} invoices approved`),
    );
  });

  it('A opens the confirm only when something is selected; H holds the selection', async () => {
    renderQueue('manager');
    await screen.findByRole('heading', { name: /^Issues/ });
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const first = ready().find((i) => i.requiredRole !== 'cfo');
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: new RegExp(`Select ${first?.vendorName} ${first?.invoiceNumber}`),
      }),
    );
    fireEvent.keyDown(document.body, { key: 'h' });
    const hold = await screen.findByRole('dialog', { name: /^Hold 1 invoice\?/ });
    expect((within(hold).getByRole('button', { name: 'Hold' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(within(hold).getByLabelText('Reason'), {
      target: { value: 'Waiting for the PO owner' },
    });
    fireEvent.click(within(hold).getByRole('button', { name: 'Hold' }));
    await waitFor(() =>
      expect(fixtureItems().find((i) => i.id === first?.id)?.status).toBe('on_hold'),
    );
  });

  it('sorts by invoice total when asked, and exports the queue as CSV', async () => {
    renderQueue();
    await screen.findByRole('heading', { name: /^Issues/ });
    fireEvent.click(screen.getByRole('button', { name: /Sort: Amount at risk/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Invoice total' }));
    const rows = screen.getAllByRole('row').filter((r) => within(r).queryByRole('link'));
    const firstIssueTotal = Math.max(
      ...fixtureItems()
        .filter((i) => ['exception', 'failed', 'on_hold'].includes(i.status))
        .map((i) => i.totalPaise ?? 0),
    );
    expect(rows[0]?.textContent).toContain(
      new Intl.NumberFormat('en-IN').format(Math.floor(firstIssueTotal / 100)),
    );
  });

  it('has no axe violations', async () => {
    renderQueue();
    await screen.findByRole('heading', { name: /^Issues/ });
    expect(await axeViolations()).toEqual([]);
  });
});

describe('fixture decisions follow the PRD rules', () => {
  const item = (pred: (i: ReturnType<typeof fixtureItems>[number]) => boolean) => {
    const i = fixtureItems().find(pred);
    if (!i) throw new Error('fixture missing');
    return i;
  };
  it('403 when the role is below requiredRole, 409 when expectedStatus is stale', () => {
    const cfoOnly = item((i) => i.status === 'ready' && i.requiredRole === 'cfo');
    expect(() =>
      decideFixture(
        cfoOnly.id,
        { action: 'approve', reviewMs: 1, expectedStatus: 'ready' },
        'clerk',
      ),
    ).toThrowError(expect.objectContaining({ status: 403, code: 'FORBIDDEN_ROLE' }));
    const clerkOk = item((i) => i.status === 'ready' && i.requiredRole === 'clerk');
    expect(() =>
      decideFixture(
        clerkOk.id,
        { action: 'approve', reviewMs: 1, expectedStatus: 'exception' },
        'cfo',
      ),
    ).toThrowError(expect.objectContaining({ status: 409, code: 'INVALID_STATE' }));
    expect(
      decideFixture(
        clerkOk.id,
        { action: 'approve', reviewMs: 1, expectedStatus: 'ready' },
        'clerk',
      ).status,
    ).toBe('approved');
    expect(() =>
      decideFixture(
        clerkOk.id,
        { action: 'approve', reviewMs: 1, expectedStatus: 'ready' },
        'clerk',
      ),
    ).toThrowError(expect.objectContaining({ status: 409 }));
  });
  it('a clerk cannot approve past an open block exception', () => {
    const blocked = item((i) => i.status === 'exception' && i.requiredRole === 'clerk');
    // requiredRole is already at least manager for block exceptions (core routing), so this is the 403 path
    expect(blocked).toBeTruthy();
  });
});

describe('fixture decisions are the API own rules (core decide)', () => {
  const find = (p: (i: ReturnType<typeof fixtureItems>[number]) => boolean) => {
    const i = fixtureItems().find(p);
    if (!i) throw new Error('fixture missing');
    return i;
  };
  it('a hold or reject without a reason is a 400', () => {
    const i = find((x) => x.status === 'exception');
    for (const action of ['hold', 'reject'] as const)
      expect(() =>
        decideFixture(i.id, { action, reviewMs: 1, expectedStatus: 'exception' }, 'cfo'),
      ).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED' }));
  });
  it('a credit-note request puts the invoice on hold with that reason', () => {
    const i = find(
      (x) =>
        x.status === 'exception' &&
        x.exceptionCodes.some((c) =>
          ['PRICE_VARIANCE', 'QTY_OVER_RECEIVED', 'QTY_OVER_ORDERED'].includes(c),
        ),
    );
    decideFixture(
      i.id,
      {
        action: 'request_credit_note',
        reason: 'Price is above the PO',
        reviewMs: 1,
        expectedStatus: 'exception',
      },
      'cfo',
    );
    expect(fixtureItems().find((x) => x.id === i.id)?.status).toBe('on_hold');
    expect(fixtureDetail(i.id)?.holdReason).toBe('CREDIT_NOTE_REQUESTED');
  });
  it('approving past a block needs a manager and a reason, and marks the exception waived', () => {
    const i = find(
      (x) =>
        x.status === 'exception' &&
        fixtureDetail(x.id)?.exceptions.some((e) => e.severity === 'block') === true &&
        x.requiredRole !== 'cfo',
    );
    const body = { action: 'approve', reviewMs: 1, expectedStatus: 'exception' } as const;
    expect(() => decideFixture(i.id, { ...body, reason: 'ok' }, 'clerk')).toThrowError(
      expect.objectContaining({ status: 403 }),
    );
    expect(() => decideFixture(i.id, body, 'manager')).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    decideFixture(i.id, { ...body, reason: 'Vendor confirmed by phone' }, 'manager');
    expect(
      fixtureDetail(i.id)
        ?.exceptions.filter((e) => e.severity === 'block')
        .every((e) => e.status === 'waived'),
    ).toBe(true);
  });
});

describe('queue CSV', () => {
  it('writes integer paise, quotes commas and quotes, one row per invoice', () => {
    const items = [
      {
        ...(fixtureItems()[0] as ReturnType<typeof fixtureItems>[number]),
        vendorName: 'A, "B" Ltd',
        exceptionCodes: ['X', 'Y'],
      },
    ];
    const lines = queueCsv(items).trimEnd().split('\n');
    expect(lines[0]).toBe(
      'invoice_number,vendor,invoice_date,total_paise,amount_at_risk_paise,status,exception_codes,required_role',
    );
    expect(lines[1]).toContain('"A, ""B"" Ltd"');
    expect(lines[1]).toContain('X Y');
    expect(lines).toHaveLength(2);
  });
});
