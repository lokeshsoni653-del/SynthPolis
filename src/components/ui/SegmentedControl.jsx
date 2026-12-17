import React from 'react';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { motion } from 'motion/react';
import { cn } from '../../lib/cn.js';

export function SegmentedControl({
  value,
  onValueChange,
  options,
  layoutId = 'segmented-active',
  ariaLabel = 'Filter options',
  className,
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onValueChange(next);
      }}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-[12px] border border-border bg-surface p-1 max-w-full overflow-x-auto no-scrollbar',
        className
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <ToggleGroup.Item
            key={opt.value}
            value={opt.value}
            className={cn(
              'relative z-10 shrink-0 inline-flex items-center gap-1 sm:gap-1.5 rounded-[9px] px-1.5 sm:px-3 py-1.5 text-[11.5px] sm:text-[13px] font-medium whitespace-nowrap transition-colors',
              active ? 'text-ink' : 'text-muted hover:text-ink'
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                className="absolute inset-0 -z-10 rounded-[9px] bg-surface-2 border border-border-strong/60 shadow-xs"
              />
            )}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span className="font-mono text-[10px] sm:text-[11px] text-dim">{opt.count}</span>
            )}
          </ToggleGroup.Item>
        );
      })}
    </ToggleGroup.Root>
  );
}
