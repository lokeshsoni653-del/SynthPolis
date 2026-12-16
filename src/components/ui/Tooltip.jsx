import React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn } from '../../lib/cn.js';

export function TooltipProvider({ children }) {
  return (
    <TooltipPrimitive.Provider delayDuration={240} skipDelayDuration={120}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export function Tooltip({ content, side = 'top', align = 'center', children }) {
  if (!content) return children;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={6}
          className={cn(
            'z-50 max-w-[260px] rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-xs text-ink shadow-lg',
            'animate-in fade-in-0 zoom-in-95 duration-150'
          )}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
