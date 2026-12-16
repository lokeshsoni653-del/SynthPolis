import React from 'react';
import { cn } from '../../lib/cn.js';

const TONES = {
  default: 'bg-surface-2 text-muted border-border',
  verified:
    'bg-indigo-500/12 text-indigo-300 border-indigo-400/25 dark:bg-indigo-500/14 dark:text-indigo-300 light:text-indigo-700',
  external: 'bg-amber-500/12 text-amber-500 border-amber-500/25',
  soon: 'bg-surface-2 text-dim border-border text-[10px] px-1.5 py-0',
  live: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25',
  preview: 'bg-amber-500/10 text-amber-500 border-amber-500/25',
  thought: 'bg-thought-bg text-[var(--thought-label)] border-thought-border',
};

export function Badge({ tone = 'default', className, children, ...props }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium leading-4 whitespace-nowrap',
        TONES[tone] || TONES.default,
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
