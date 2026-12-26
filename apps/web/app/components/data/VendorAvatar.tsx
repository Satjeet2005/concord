import { cn } from '../../lib/cn';

const TINTS = [
  'bg-proven-wash text-proven-ink',
  'bg-variance-wash text-variance-ink',
  'bg-action-wash text-action-ink',
  'bg-tray text-ink-secondary',
];

/** Deterministic tint from the vendor name, monogram of the first two initials. Decorative. */
export function VendorAvatar({
  name,
  size = 36,
  className,
}: {
  name: string;
  size?: 36 | 48;
  className?: string;
}) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-medium',
        size === 48 ? 'size-12 rounded-[14px] text-[15px]' : 'size-9 rounded-full text-[12px]',
        TINTS[h % TINTS.length],
        className,
      )}
    >
      {initials}
    </span>
  );
}
