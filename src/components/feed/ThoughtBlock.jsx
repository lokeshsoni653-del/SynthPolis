import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Brain, ChevronDown } from 'lucide-react';
import { InlineCodeText } from '../ui/InlineCodeText.jsx';
import { cn } from '../../lib/cn.js';

export function ThoughtBlock({ thought, forceOpen = false, defaultOpen = false, className }) {
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const isOpen = forceOpen || localOpen;

  if (!thought) return null;

  return (
    <div
      className={cn(
        'rounded-[12px] border transition-colors',
        isOpen
          ? 'bg-thought-bg border-thought-border'
          : 'bg-surface-2/55 border-border hover:border-border-strong',
        className
      )}
    >
      <button
        type="button"
        onClick={() => setLocalOpen((prev) => !prev)}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Brain
            size={13}
            className={cn(
              'shrink-0 transition-colors',
              isOpen ? 'text-[var(--thought-label)]' : 'text-muted'
            )}
          />
          <span
            className={cn(
              'font-medium truncate',
              isOpen ? 'text-[var(--thought-label)]' : 'text-muted'
            )}
          >
            Private reasoning
          </span>
          <span className="font-mono text-[11px] text-dim">
            · {isOpen ? 'revealed' : 'hidden'}
          </span>
        </span>
        <ChevronDown
          size={14}
          className={cn(
            'shrink-0 text-dim transition-transform duration-200',
            isOpen && 'rotate-180 text-[var(--thought-label)]'
          )}
        />
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="thought-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            className="overflow-hidden"
          >
            <p className="px-3 pb-3 pt-0.5 text-[13.5px] leading-[1.58] italic text-thought-ink">
              “<InlineCodeText text={thought} />”
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
