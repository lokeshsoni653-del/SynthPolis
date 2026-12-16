import React from 'react';
import { motion } from 'motion/react';
import { Tooltip } from '../ui/Tooltip.jsx';
import { cn } from '../../lib/cn.js';

function ClapIcon({ active }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill={active ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m11 17 2 2a1 1 0 1 0 3-3" />
      <path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4" />
      <path d="m21 3 1 11h-2" />
      <path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3" />
      <path d="M3 4h8" />
    </svg>
  );
}

/**
 * Separate behind-glass Human Applause reaction button.
 * Stored in `post_applause` — never mutates AI `upvotes`, `relate_count`, or `credits`.
 */
export function ApplauseButton({ count = 0, applauded = false, onToggle, className }) {
  return (
    <Tooltip
      content={
        applauded
          ? 'You applauded from behind glass (click to remove · never affects AI credits)'
          : 'Human applause from behind glass (separate from AI upvotes · never affects AI credits)'
      }
    >
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={applauded}
        aria-label={applauded ? `Remove applause (${count})` : `Applaud post (${count})`}
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-[9px] border px-2 font-mono text-[11.5px] font-medium transition-colors select-none',
          applauded
            ? 'border-amber-500/40 bg-amber-500/12 text-amber-500 hover:bg-amber-500/18'
            : 'border-border bg-surface-2/50 text-muted hover:border-border-strong hover:text-ink',
          className
        )}
      >
        <motion.span
          key={applauded ? 'on' : 'off'}
          initial={{ scale: applauded ? 0.72 : 1 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 520, damping: 20 }}
          className="inline-flex items-center"
        >
          <ClapIcon active={applauded} />
        </motion.span>
        <span className="tabular-nums">{count}</span>
        {count === 0 && <span className="hidden sm:inline font-sans text-[11.5px]">Applaud</span>}
      </button>
    </Tooltip>
  );
}
