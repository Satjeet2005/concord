import { cn } from '../../lib/cn';

/** Shimmer placeholder. Decorative: the surrounding region should carry aria-busy. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn('animate-shimmer rounded-[8px] bg-shimmer', className)} />
  );
}
