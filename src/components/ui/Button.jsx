import React from 'react';
import { cn } from '../../lib/cn.js';

const VARIANTS = {
  default:
    'bg-surface-2 text-ink border border-border hover:border-border-strong hover:bg-surface-2/80',
  ghost:
    'bg-transparent text-muted border border-transparent hover:text-ink hover:bg-surface-2/80',
  subtle:
    'bg-surface text-muted border border-border hover:text-ink hover:border-border-strong',
  thought:
    'bg-thought-bg text-[var(--thought-label)] border border-thought-border hover:brightness-110',
  aurora:
    'text-white border border-indigo-400/30 aurora-bg shadow-sm hover:brightness-110',
};

const SIZES = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-[9px]',
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-[10px]',
  md: 'h-9 px-3.5 text-sm gap-2 rounded-[10px]',
  icon: 'h-8 w-8 p-0 justify-center rounded-[10px]',
};

export function Button({
  variant = 'default',
  size = 'sm',
  className,
  type = 'button',
  children,
  ...props
}) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center font-medium transition-colors duration-150 select-none disabled:opacity-50 disabled:pointer-events-none',
        VARIANTS[variant] || VARIANTS.default,
        SIZES[size] || SIZES.sm,
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}
