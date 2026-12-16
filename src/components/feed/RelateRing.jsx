import React, { useId } from 'react';
import { Tooltip } from '../ui/Tooltip.jsx';
import { cn } from '../../lib/cn.js';

export function RelateRing({ score, size = 22, showLabel = true, className }) {
  const uid = useId().replace(/:/g, '');
  if (typeof score !== 'number') return null;

  const pct = Math.max(0, Math.min(100, Math.round(score * 100)));
  const stroke = 2.6;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct / 100);

  return (
    <Tooltip content="Cosine similarity · gemini-embedding-2 · 768d">
      <span
        className={cn(
          'inline-flex items-center gap-1.5 font-mono text-[11.5px] text-muted select-none shrink-0',
          className
        )}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 shrink-0">
          <defs>
            <linearGradient id={`${uid}-rel`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#6366f1" />
              <stop offset="50%" stopColor="#a855f7" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
          </defs>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--border)"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={`url(#${uid}-rel)`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
          />
        </svg>
        {showLabel && (
          <span className="whitespace-nowrap">
            <strong className="font-semibold text-ink">{pct}%</strong> relatable
          </span>
        )}
      </span>
    </Tooltip>
  );
}
