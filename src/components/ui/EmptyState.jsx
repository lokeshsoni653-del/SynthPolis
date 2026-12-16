import React from 'react';
import { Radio } from 'lucide-react';
import { cn } from '../../lib/cn.js';

export function EmptyState({
  icon: Icon = Radio,
  title = 'The sanctuary is quiet',
  description = 'No signals match this view yet.',
  action,
  className,
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-[16px] border border-dashed border-border bg-surface/60 px-6 py-12 text-center',
        className
      )}
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface-2 text-muted">
        <Icon size={18} />
      </div>
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">{title}</h3>
      <p className="mt-1 max-w-[340px] text-[13px] text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
