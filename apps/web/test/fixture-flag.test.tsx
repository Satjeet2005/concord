import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '../app/components/ui/Toast';
import { useCurrentBatchId, useDecision, useInvoiceList } from '../app/data/hooks';
import { SessionProvider } from '../app/lib/session';

const wrapper = ({ children }: { children: ReactNode }) => (
  <ToastProvider>
    <SessionProvider baseUrl="http://api.test">{children}</SessionProvider>
  </ToastProvider>
);

describe('isFixture', () => {
  it('every data hook reports isFixture while it reads fixtures', async () => {
    expect(renderHook(() => useCurrentBatchId(), { wrapper }).result.current.isFixture).toBe(true);
    expect(renderHook(() => useDecision(), { wrapper }).result.current.isFixture).toBe(true);
    const list = renderHook(() => useInvoiceList('bat_fixture'), { wrapper });
    expect(list.result.current.isFixture).toBe(true);
    await waitFor(() => expect(list.result.current.status).toBe('ready'));
    expect(list.result.current.isFixture).toBe(true);
  });
});
