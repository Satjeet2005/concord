import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable } from '../app/components/data/DataTable';
import { MatchDots } from '../app/components/data/MatchDots';
import { WaffleBar } from '../app/components/data/WaffleBar';
import { HoldToConfirmButton } from '../app/components/ui/HoldToConfirmButton';
import { Modal } from '../app/components/ui/Overlay';
import { SegmentedControl } from '../app/components/ui/SegmentedControl';
import { type PillTone, StatusPill } from '../app/components/ui/StatusPill';
import { formatDate, formatInr, formatQty, formatRateBp } from '../app/lib/money';

afterEach(() => vi.useRealTimers());

describe('money', () => {
  it('groups lakhs and crores and keeps exact paise', () => {
    expect(formatInr(39462000)).toBe('₹3,94,620.00');
    expect(formatInr(5)).toBe('₹0.05');
    expect(formatInr(-123456789)).toBe('-₹12,34,567.89');
    expect(formatInr(100_000_000_000)).toBe('₹1,00,00,00,000.00');
  });
  it('formats milli-units, basis points and ISO dates without floats', () => {
    expect(formatQty(2500, 'KG')).toBe('2.5 KG');
    expect(formatQty(27000)).toBe('27');
    expect(formatRateBp(1800)).toBe('18%');
    expect(formatRateBp(250)).toBe('2.5%');
    expect(formatDate('2026-09-29')).toBe('29 Sep 2026');
  });
});

describe('StatusPill', () => {
  it.each(['proven', 'variance', 'action', 'blocked', 'neutral'] as PillTone[])(
    '%s pill has an icon and a word',
    (tone) => {
      const { container } = render(<StatusPill tone={tone}>Word</StatusPill>);
      expect(container.querySelector('svg')).not.toBeNull();
      expect(container.textContent).toBe('Word');
    },
  );
});

function SegHarness() {
  const [v, setV] = useState<'a' | 'b' | 'c'>('a');
  return (
    <SegmentedControl
      label="Filter"
      value={v}
      onChange={setV}
      segments={[
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
        { value: 'c', label: 'C' },
      ]}
    />
  );
}

describe('SegmentedControl', () => {
  it('moves selection and focus with arrow keys and wraps', () => {
    render(<SegHarness />);
    const radios = screen.getAllByRole('radio');
    radios[0]?.focus();
    fireEvent.keyDown(radios[0] as Element, { key: 'ArrowRight' });
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radios[1]);
    fireEvent.keyDown(radios[1] as Element, { key: 'ArrowLeft' });
    fireEvent.keyDown(radios[0] as Element, { key: 'ArrowLeft' });
    expect(radios[2]?.getAttribute('aria-checked')).toBe('true');
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
  });
});

describe('HoldToConfirmButton', () => {
  it('confirms only after the full 600 ms hold', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(<HoldToConfirmButton onConfirm={onConfirm}>Approve</HoldToConfirmButton>);
    const b = screen.getByRole('button', { name: 'Approve' });
    fireEvent.pointerDown(b);
    act(() => vi.advanceTimersByTime(599));
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
  it('cancels on early release', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(<HoldToConfirmButton onConfirm={onConfirm}>Approve</HoldToConfirmButton>);
    const b = screen.getByRole('button', { name: 'Approve' });
    fireEvent.pointerDown(b);
    act(() => vi.advanceTimersByTime(300));
    fireEvent.pointerUp(b);
    act(() => vi.advanceTimersByTime(1000));
    expect(onConfirm).not.toHaveBeenCalled();
  });
  it('works from the keyboard: Space held for 600 ms, a tap does nothing', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(<HoldToConfirmButton onConfirm={onConfirm}>Approve</HoldToConfirmButton>);
    const b = screen.getByRole('button', { name: 'Approve' });
    fireEvent.keyDown(b, { key: ' ' });
    act(() => vi.advanceTimersByTime(100));
    fireEvent.keyUp(b, { key: ' ' });
    act(() => vi.advanceTimersByTime(1000));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.keyDown(b, { key: ' ' });
    act(() => vi.advanceTimersByTime(600));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Confirm">
        <button type="button">First</button>
        <button type="button">Last</button>
      </Modal>
    </>
  );
}

describe('Modal focus handling', () => {
  it('moves focus in, traps Tab, closes on Esc and returns focus', async () => {
    render(<ModalHarness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

describe('DataTable', () => {
  type Row = { id: string; name: string };
  const rows: Row[] = [
    { id: '1', name: 'Ahuja' },
    { id: '2', name: 'Bakshi' },
    { id: '3', name: 'Choudhury' },
  ];
  const columns = [
    {
      id: 'name',
      header: 'Vendor',
      cell: (r: Row) => (
        <button type="button" data-row-action>
          {r.name}
        </button>
      ),
    },
  ];
  it('has no clickable rows and J/K rove between row actions', () => {
    render(<DataTable caption="Vendors" columns={columns} data={rows} getRowId={(r) => r.id} />);
    expect(screen.getAllByRole('row')).toHaveLength(4);
    const buttons = screen.getAllByRole('button');
    buttons[0]?.focus();
    fireEvent.keyDown(buttons[0] as Element, { key: 'j' });
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(buttons[1] as Element, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(buttons[2]);
    fireEvent.keyDown(buttons[2] as Element, { key: 'j' });
    expect(document.activeElement).toBe(buttons[2]);
    fireEvent.keyDown(buttons[2] as Element, { key: 'k' });
    expect(document.activeElement).toBe(buttons[1]);
  });
});

describe('data components say it in words', () => {
  it('WaffleBar summarises counts for assistive tech, for any batch size', () => {
    render(
      <WaffleBar
        label="Batch"
        blocks={['approved', 'approved', 'issue', ...Array<'held'>(47).fill('held')]}
      />,
    );
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      'Batch: 2 approved by rules, 47 held, 1 issue',
    );
  });
  it('MatchDots names each dot', () => {
    render(<MatchDots inv="matched" po="matched" rcv="missing" />);
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      'Invoice matched, PO matched, Receipt missing',
    );
  });
});
