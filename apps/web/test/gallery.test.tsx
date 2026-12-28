import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DevComponents from '../app/routes/dev.components';
import { axeViolations } from './axe';
import fixtures from './fixtures/dev.json';

describe('/dev/components', () => {
  it('renders from generator fixtures with no axe violations', async () => {
    render(<DevComponents />);
    expect(fixtures.invoices.length).toBeGreaterThan(10);
    expect(screen.getByRole('heading', { level: 1, name: 'Components' })).toBeTruthy();
    // A real vendor from the dev split shows up in the table.
    expect(
      screen.getAllByText(fixtures.invoices[0]?.item.vendorName as string).length,
    ).toBeGreaterThan(0);
    expect(await axeViolations()).toEqual([]);
  });

  it('has no axe violations with the modal open', async () => {
    render(<DevComponents />);
    fireEvent.click(screen.getByRole('button', { name: 'Open modal' }));
    expect(screen.getByRole('dialog', { name: 'Approve as billed?' })).toBeTruthy();
    expect(await axeViolations()).toEqual([]);
  });

  it('has no axe violations with the drawer open', async () => {
    render(<DevComponents />);
    fireEvent.click(screen.getByRole('button', { name: 'Open drawer' }));
    expect(screen.getByRole('dialog', { name: 'Ask Concord' })).toBeTruthy();
    expect(await axeViolations()).toEqual([]);
  });

  it('has no axe violations with the popover open and a toast showing', async () => {
    render(<DevComponents />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort: amount at risk' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toast: error' }));
    expect(screen.getByRole('status').textContent).toContain('Another reviewer');
    expect(await axeViolations()).toEqual([]);
  });
});

describe('axe harness', () => {
  it('does report a real violation, so the clean results above mean something', async () => {
    const bad = render(<button type="button" />);
    expect((await axeViolations(bad.container)).join()).toContain('button-name');
  });
});
