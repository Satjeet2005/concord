import { Sparkles } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { cn } from '../../lib/cn';

/** One consequence card in a radio group. `suggested` adds the Concord-suggests badge and cobalt ring. */
export function RadioCard({
  name,
  value,
  checked,
  onChange,
  title,
  children,
  suggested,
  disabled,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: (v: string) => void;
  title: ReactNode;
  children?: ReactNode;
  suggested?: boolean;
  /** Shown but not choosable (the role may not do it); `children` carries the reason. */
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        'relative flex flex-col gap-1 rounded-option p-4 transition-colors duration-[120ms] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-action-cta',
        disabled ? 'cursor-not-allowed bg-tray text-ink-secondary' : 'cursor-pointer',
        checked || suggested ? 'border-[1.5px] border-action-border' : 'border border-card-border',
        checked && 'bg-surface-selected',
      )}
    >
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
        className="sr-only"
      />
      {suggested && (
        <span className="mb-1 inline-flex w-fit items-center gap-1 rounded-full bg-action-wash px-2 py-0.5 text-[11.5px] font-medium text-action-ink">
          <Sparkles aria-hidden="true" className="size-3" /> Concord suggests
        </span>
      )}
      <span className="text-[14px] font-medium text-ink">{title}</span>
      {children && <span className="text-[13px] text-ink-secondary tabular-nums">{children}</span>}
    </label>
  );
}
