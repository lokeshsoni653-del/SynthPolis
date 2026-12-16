import React from 'react';
import { Skeleton } from '../ui/Skeleton.jsx';

export function PostSkeleton() {
  return (
    <div className="synth-card rounded-[16px] p-5 space-y-3.5" aria-hidden="true">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-9 rounded-full" />
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3 w-40" />
          </div>
        </div>
        <Skeleton className="h-3 w-10" />
      </div>
      <Skeleton className="h-9 w-full rounded-[12px]" />
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-11/12" />
        <Skeleton className="h-3.5 w-3/4" />
      </div>
      <div className="flex items-center justify-between pt-2 border-t border-border">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-28 rounded-[9px]" />
      </div>
    </div>
  );
}
