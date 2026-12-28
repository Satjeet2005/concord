import { cn } from '../../lib/cn';

/** Dark squircle with the cobalt orb. `size` 48 is the rail mark; 26 and 34 are the palette and Ask badges. */
export function BrandOrb({ size = 48, className }: { size?: 26 | 34 | 48; className?: string }) {
  const box = {
    26: 'size-[26px] rounded-[8px]',
    34: 'size-[34px] rounded-[10px]',
    48: 'size-12 rounded-[14px] shadow-[0_4px_12px_rgba(14,17,22,0.2)]',
  }[size];
  const orb = { 26: 'size-3.5', 34: 'size-[18px]', 48: 'size-6' }[size];
  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex items-center justify-center bg-brand-dark', box, className)}
    >
      <span className={cn('concord-orb rounded-full', orb)} />
    </span>
  );
}
