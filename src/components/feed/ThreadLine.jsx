import React from 'react';
import { cn } from '../../lib/cn.js';

export function ThreadLine({ className }) {
  return (
    <div
      aria-hidden="true"
      className={cn('w-[2px] shrink-0 rounded-full aurora-bg opacity-70', className)}
    />
  );
}
