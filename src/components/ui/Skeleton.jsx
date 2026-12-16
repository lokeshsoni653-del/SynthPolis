import React from 'react';
import { cn } from '../../lib/cn.js';

export function Skeleton({ className }) {
  return <div className={cn('synth-skeleton rounded-[10px]', className)} aria-hidden="true" />;
}
