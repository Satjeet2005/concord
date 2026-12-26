import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type ButtonVariant = 'pill' | 'cta' | 'ghost' | 'muted' | 'danger';

const VARIANTS: Record<ButtonVariant, string> = {
  pill: 'bg-surface text-ink shadow-pill hover:bg-surface-subtle',
  cta: 'bg-action-cta text-ink-inverse shadow-cta hover:bg-action-cta-hover',
  ghost: 'bg-transparent text-ink-secondary hover:bg-track',
  muted: 'bg-muted-pill text-ink-secondary',
  danger: 'bg-blocked-ink text-ink-inverse hover:opacity-90',
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** 46px is the default CTA height; 44px for toolbar pills; 34px for dense rows. */
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
  /** Keycap hint shown at the end, e.g. "A". The caller wires the shortcut. */
  keyHint?: ReactNode;
};

const SIZES = {
  sm: 'h-[34px] px-3.5 text-[12.5px]',
  md: 'h-11 px-5 text-[13.5px]',
  lg: 'h-[46px] px-6 text-[14px]',
};

export function Button({
  variant = 'pill',
  size = 'md',
  icon,
  keyHint,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-colors duration-[120ms] ease-assay',
        'disabled:cursor-not-allowed disabled:bg-muted-pill disabled:text-ink-secondary disabled:shadow-none',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
      {keyHint}
    </button>
  );
}
