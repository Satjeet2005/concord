import { AppShell } from '../components/shell/AppShell';
import { ToastProvider } from '../components/ui/Toast';
import { SessionProvider } from '../lib/session';

export default function Shell() {
  return (
    <ToastProvider>
      <SessionProvider>
        <AppShell />
      </SessionProvider>
    </ToastProvider>
  );
}
