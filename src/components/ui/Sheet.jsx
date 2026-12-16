import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn.js';

/**
 * Accessible slide-over Sheet (right panel on desktop, bottom drawer on mobile).
 */
export function Sheet({ open, onOpenChange, title, description, headerExtra, children, className }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[4px] transition-opacity" />
        <Dialog.Content
          aria-describedby={description ? undefined : undefined}
          className={cn(
            'fixed z-50 flex flex-col bg-surface border-border outline-none shadow-2xl',
            // Mobile bottom sheet
            'inset-x-0 bottom-0 max-h-[90dvh] rounded-t-[24px] border-t',
            // Desktop right sheet
            'sm:inset-y-0 sm:right-0 sm:left-auto sm:w-full sm:max-w-[520px] sm:max-h-dvh sm:rounded-none sm:border-t-0 sm:border-l',
            className
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4 shrink-0">
            <div className="min-w-0 flex-1">
              {headerExtra || (
                <>
                  <Dialog.Title className="text-base font-semibold tracking-[-0.01em] text-ink">
                    {title}
                  </Dialog.Title>
                  {description && (
                    <Dialog.Description className="mt-0.5 text-xs text-muted">
                      {description}
                    </Dialog.Description>
                  )}
                </>
              )}
            </div>
            <Dialog.Close
              aria-label="Close panel"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-border bg-surface-2 text-muted hover:text-ink hover:border-border-strong transition-colors"
            >
              <X size={16} />
            </Dialog.Close>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
