import { Clock, WifiOff } from 'lucide-react';
import type { SocketStatus } from '../../lib/batchSocket';

/** Gemini free-tier quota is used up: processing pauses until the reset at midnight Pacific. */
export function QuotaBanner({ resetsAtLabel }: { resetsAtLabel?: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-full bg-variance-wash px-5 py-2.5 text-[13.5px] text-variance-ink"
    >
      <Clock aria-hidden="true" className="size-4 shrink-0" />
      <span>
        <strong className="font-medium">Model quota used up.</strong> Processing is paused until it
        resets{resetsAtLabel ? ` ${resetsAtLabel}` : ' at midnight Pacific'}. Invoices already read
        stay available.
      </span>
    </div>
  );
}

/** Shown while the live connection is down; state is refetched when it comes back. */
export function ConnectionBanner({ status }: { status: SocketStatus }) {
  if (status !== 'reconnecting') return null;
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-full bg-action-wash px-5 py-2.5 text-[13.5px] text-action-ink"
    >
      <WifiOff aria-hidden="true" className="size-4 shrink-0" />
      <span>
        <strong className="font-medium">Live connection lost.</strong> Reconnecting; the view will
        catch up on its own.
      </span>
    </div>
  );
}
